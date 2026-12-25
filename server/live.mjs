// The voice relay. Browser <-> this server <-> Vertex AI Live.
// The browser can only send microphone audio and "end". The setup (persona, model, limits)
// is composed here, so a client cannot change who the AI is or how long a call may run.
import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import { GoogleAuth } from 'google-auth-library';
import { cfg } from './config.mjs';
import { getUser, saveUser, validUid, userExists, exclusive, blockedReason, bumpUsage, callSeconds } from './store.mjs';
import { debriefDue } from './intros.mjs';
import { systemPrompt, CUE_GREET, CUE_WIND_DOWN } from './persona.mjs';
import { regionClosed } from './region.mjs';
import { writeUp } from './writeup.mjs';

const IN_MIME = 'audio/pcm;rate=16000'; // what the browser sends: 16 kHz signed 16-bit mono
let active = 0;
const calls = new Set(); // how to end each call in progress
let auth;

function cookie(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : '';
}

function loudness(buf) {
  let sum = 0, n = 0;
  for (let i = 0; i + 1 < buf.length; i += 8) { const v = buf.readInt16LE(i) / 32768; sum += v * v; n++; }
  return n ? Math.sqrt(sum / n) : 0;
}

/** Real upstream: Vertex AI Live over WebSocket, authenticated with Application Default Credentials. */
async function dialVertex(c, system, on) {
  auth ||= new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
  const token = await auth.getAccessToken();
  const up = new WebSocket(
    `wss://${c.location}-aiplatform.googleapis.com/ws/google.cloud.aiplatform.v1.LlmBidiService/BidiGenerateContent`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const generationConfig = { responseModalities: ['AUDIO'] };
  if (c.affective) generationConfig.enableAffectiveDialog = true;
  if (c.voice) generationConfig.speechConfig = { voiceConfig: { prebuiltVoiceConfig: { voiceName: c.voice } } };

  up.on('open', () => up.send(JSON.stringify({
    setup: {
      model: `projects/${c.project}/locations/${c.location}/publishers/google/models/${c.liveModel}`,
      generationConfig,
      systemInstruction: { parts: [{ text: system }] },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    },
  })));
  up.on('message', (data) => {
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (m.setupComplete) on.ready();
    if (m.usageMetadata) on.usage(m.usageMetadata);
    const sc = m.serverContent;
    if (!sc) return;
    if (sc.interrupted) on.interrupted();
    for (const part of sc.modelTurn?.parts || []) {
      if (part.inlineData?.data) on.audio(Buffer.from(part.inlineData.data, 'base64'));
    }
    if (sc.inputTranscription?.text) on.text('you', sc.inputTranscription.text);
    if (sc.outputTranscription?.text) on.text('ai', sc.outputTranscription.text);
    if (sc.turnComplete) on.turn();
  });
  up.on('close', (code, reason) => on.close(`upstream ${code} ${String(reason).slice(0, 200)}`));
  up.on('error', (err) => on.close(`upstream error ${err.message}`));

  return {
    sendAudio: (pcm) => up.readyState === 1 && up.send(JSON.stringify({
      realtimeInput: { mediaChunks: [{ mimeType: IN_MIME, data: pcm.toString('base64') }] },
    })),
    cue: (text) => up.readyState === 1 && up.send(JSON.stringify({
      clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true },
    })),
    close: () => { try { up.close(); } catch {} },
  };
}

/** Simulated upstream: scripted questions and a soft tone in place of speech. Costs nothing. */
function dialFake(on) {
  const lines = [
    "Hi, I'm the Worth the Wait matchmaker. I'm an AI, and this is a simulated call, so nothing here is real.",
    'What does a good Sunday look like for you?',
    'Who do you call first when something goes well?',
    "That's all for the simulation. End the call to see your profile.",
  ];
  let i = 0, timer = null, closed = false;
  const speak = () => {
    if (closed || i >= lines.length) return;
    const line = lines[i++];
    on.text('ai', line);
    const chunks = Math.ceil(Math.min(4, line.length * 0.05) * 10); // 100 ms each
    let k = 0;
    timer = setInterval(() => {
      if (closed) return clearInterval(timer);
      const pcm = Buffer.alloc(4800); // 100 ms at 24 kHz
      for (let s = 0; s < 2400; s++) {
        const t = (k * 2400 + s) / 24000;
        const env = 0.12 * Math.abs(Math.sin(t * 9)) * (0.6 + 0.4 * Math.sin(t * 2.3));
        pcm.writeInt16LE(Math.round(Math.sin(t * 2 * Math.PI * 190) * env * 32767), s * 2);
      }
      on.audio(pcm);
      if (++k >= chunks) {
        clearInterval(timer);
        on.turn();
        if (i < lines.length) timer = setTimeout(() => { on.text('you', '(simulated reply)'); on.turn(); speak(); }, 3500);
      }
    }, 100);
  };
  setTimeout(() => on.ready(), 300);
  return { sendAudio: () => {}, cue: () => speak(), close: () => { closed = true; clearInterval(timer); clearTimeout(timer); } };
}

export async function handleLive(ws, req) {
  const c = cfg();
  const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
  const refuse = (code) => { send({ type: 'error', code }); ws.close(); };

  // Same-origin only, and only for a person this server has already issued an id to.
  const origin = req.headers.origin || '';
  if (!origin || new URL(origin).host !== req.headers.host) return refuse('origin');
  const uid = cookie(req, 'wtw_uid');

  // Listen before the first wait, or a tap on "end" or a lost connection during it would be missed.
  let admitted = false;
  const s = {
    id: crypto.randomUUID(), startedAt: null, turns: [], cur: null, usage: null,
    lastVoice: Date.now(), bytes: 0, ready: false, ended: false, wound: false, tick: null,
  };
  let up = null, debrief = null, limit = 0, saving = null;
  ws.on('close', () => end('disconnect'));
  ws.on('error', () => end('disconnect'));
  ws.on('message', (data, isBinary) => {
    if (s.ended) return;
    if (!isBinary) {
      try { if (JSON.parse(data.toString()).type === 'end') end('user'); } catch {}
      return;
    }
    if (!s.ready) return;
    s.bytes += data.length;
    if (s.bytes > limit * 32000 * 1.25) return end('limit'); // 16 kHz * 2 bytes, with slack
    if (loudness(data) > 0.02) s.lastVoice = Date.now();
    up.sendAudio(data);
  });

  if (!validUid(uid) || (c.inviteOnly && !(await userExists(uid)))) return refuse('identity');
  const user = await getUser(uid);
  const agreed = new URL(req.url, 'http://x').searchParams.get('consent') === '1';
  if (!user.consentAt && regionClosed((name) => req.headers[name])) return refuse('region');
  if (!user.consentAt && !agreed) return refuse('consent');
  const blocked = await blockedReason(user);
  if (blocked) return refuse(blocked);
  debrief = await debriefDue(uid);
  limit = callSeconds(user);

  // Nothing may wait between these lines: they are what keeps two calls from starting at once.
  if (s.ended) return;
  if (active >= c.maxConcurrent) return refuse('busy');
  active++;
  admitted = true;
  calls.add(end);

  function flush() {
    if (s.cur && s.cur.text.trim()) s.turns.push({ who: s.cur.who, text: s.cur.text.trim() });
    s.cur = null;
  }

  /** Ends the call at once. Resolves when what was said has been saved. */
  function end(reason) {
    if (s.ended) return saving;
    s.ended = true;
    if (!admitted) { ws.close(); return null; }
    clearInterval(s.tick);
    up?.close();
    flush();
    saving = finish(reason).finally(() => { active--; calls.delete(end); }); // the next call may need what this one said
    return saving;
  }

  async function finish(reason) {
    const seconds = s.startedAt ? Math.round((Date.now() - s.startedAt) / 1000) : 0;
    console.log(`[call ${s.id.slice(0, 8)}] ended: ${reason}, ${seconds}s, ${s.turns.length} turns${c.fake ? ' (simulated)' : ''}`, s.usage || '');

    const spoke = s.turns.filter((t) => t.who === 'you').length;
    const worthReading = s.ready && spoke >= 2;
    let saved = false;
    // The words exist nowhere else, so a database that is briefly away gets a few chances.
    for (let left = s.ready ? 4 : 0; left > 0 && !saved; left--) {
      try {
        await exclusive(async () => {
          if (!(await userExists(uid))) return; // they deleted everything mid-call
          const fresh = await getUser(uid);
          if (fresh.sessions.some((x) => x.id === s.id)) return; // saved last time; only the answer was lost
          fresh.voiceSeconds += c.fake ? 0 : seconds;
          fresh.sessions.push({
            id: s.id, startedAt: new Date(s.startedAt).toISOString(), seconds, endReason: reason,
            simulated: c.fake, usage: s.usage, turns: s.turns, status: worthReading ? 'processing' : 'done',
            ...(debrief ? { debriefFor: debrief.id } : {}),
          });
          await saveUser(fresh);
        });
        saved = true;
      } catch (err) {
        console.error(`[call ${s.id.slice(0, 8)}] could not save the call${left > 1 ? ', trying again' : ': IT IS LOST'}: ${err.message}`);
        if (left > 1) await new Promise((r) => setTimeout(r, 1000));
      }
    }
    if (saved && worthReading) writeUp(uid);
    send({ type: 'ended', reason, learned: saved && worthReading });
    ws.close();
  }

  const on = {
    ready: () => {
      if (s.ended || s.ready) return;
      s.ready = true;
      s.startedAt = Date.now();
      s.lastVoice = Date.now();
      bumpUsage(uid).catch((err) => { // a call that cannot be counted could be repeated without limit
        console.error(`[call ${s.id.slice(0, 8)}] could not count the call: ${err.message}`);
        end('dropped');
      });
      send({ type: 'ready', maxSeconds: limit, simulated: c.fake });
      up.cue(CUE_GREET);
      s.tick = setInterval(() => {
        const elapsed = (Date.now() - s.startedAt) / 1000;
        if (elapsed >= limit) return end('time');
        if (!c.fake && Date.now() - s.lastVoice > c.idleSeconds * 1000) return end('idle');
        if (!s.wound && elapsed >= limit - 60) { s.wound = true; up.cue(CUE_WIND_DOWN); send({ type: 'winding' }); }
      }, 1000);
    },
    audio: (pcm) => ws.readyState === 1 && ws.send(pcm, { binary: true }),
    text: (who, text) => {
      if (s.cur && s.cur.who !== who) flush();
      s.cur ||= { who, text: '' };
      s.cur.text += text;
      send({ type: 'caption', who, text });
    },
    turn: () => { flush(); send({ type: 'turn' }); },
    interrupted: () => send({ type: 'interrupted' }),
    usage: (u) => { s.usage = u; },
    close: (why) => { if (!s.ended) { console.error(`[call ${s.id.slice(0, 8)}] ${why}`); end(s.ready ? 'dropped' : 'connect'); } },
  };

  try {
    if (!user.consentAt) {
      await exclusive(async () => saveUser({ ...(await getUser(uid)), consentAt: new Date().toISOString() }));
      if (s.ended) return;
    }
    up = c.fake ? dialFake(on) : await dialVertex(c, systemPrompt(user, limit, { debrief: !!debrief }), on);
    if (s.ended) up.close();
  } catch (err) {
    console.error(`[call ${s.id.slice(0, 8)}] could not connect: ${err.message}`);
    end('connect');
  }
}

/** The server is being stopped: end every call and wait until what was said is saved. */
export const endAll = () => Promise.allSettled([...calls].map((end) => end('dropped')));
