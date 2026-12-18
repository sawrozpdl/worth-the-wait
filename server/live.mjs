// The voice relay. Browser <-> this server <-> Vertex AI Live.
// The browser can only send microphone audio and "end". The setup (persona, model, limits)
// is composed here, so a client cannot change who the AI is or how long a call may run.
import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import { GoogleAuth } from 'google-auth-library';
import { cfg } from './config.mjs';
import { getUser, saveUser, validUid, userExists, blockedReason, bumpUsage } from './store.mjs';
import { debriefDue, getIntro, saveIntro } from './intros.mjs';
import { systemPrompt, CUE_GREET, CUE_WIND_DOWN } from './persona.mjs';
import { extractAfterCall } from './extract.mjs';

const IN_MIME = 'audio/pcm;rate=16000'; // what the browser sends: 16 kHz signed 16-bit mono
let active = 0;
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
  if (!validUid(uid) || (c.inviteOnly && !userExists(uid))) return refuse('identity');

  const user = getUser(uid);
  const agreed = new URL(req.url, 'http://x').searchParams.get('consent') === '1';
  if (!user.consentAt && !agreed) return refuse('consent');
  const blocked = blockedReason(user);
  if (blocked) return refuse(blocked);
  if (active >= c.maxConcurrent) return refuse('busy');

  if (!user.consentAt) { user.consentAt = new Date().toISOString(); saveUser(user); }

  active++;
  const s = {
    id: crypto.randomUUID(), startedAt: null, turns: [], cur: null, usage: null,
    lastVoice: Date.now(), bytes: 0, ready: false, ended: false, wound: false, tick: null,
  };
  const maxBytes = c.maxCallSeconds * 32000 * 1.25; // 16 kHz * 2 bytes, with slack
  let up = null;
  const debrief = debriefDue(uid);

  const flush = () => {
    if (s.cur && s.cur.text.trim()) s.turns.push({ who: s.cur.who, text: s.cur.text.trim() });
    s.cur = null;
  };

  const end = (reason) => {
    if (s.ended) return;
    s.ended = true;
    active--;
    clearInterval(s.tick);
    up?.close();
    flush();
    const seconds = s.startedAt ? Math.round((Date.now() - s.startedAt) / 1000) : 0;
    console.log(`[call ${s.id.slice(0, 8)}] ended: ${reason}, ${seconds}s, ${s.turns.length} turns${c.fake ? ' (simulated)' : ''}`, s.usage || '');

    const spoke = s.turns.filter((t) => t.who === 'you').length;
    const worthReading = s.ready && spoke >= 2;
    if (s.ready) {
      const fresh = getUser(uid);
      fresh.voiceSeconds += c.fake ? 0 : seconds;
      fresh.sessions.push({
        id: s.id, startedAt: new Date(s.startedAt).toISOString(), seconds, endReason: reason,
        simulated: c.fake, usage: s.usage, turns: s.turns, status: worthReading ? 'processing' : 'done',
      });
      saveUser(fresh);
      if (worthReading) {
        extractAfterCall(fresh, s.turns).then((r) => {
          const u = getUser(uid);
          Object.assign(u, { profile: r.profile, strength: r.strength, ready: r.ready, missing: r.missing });
          u.sessions.find((x) => x.id === s.id).status = 'done';
          saveUser(u);
          const intro = debrief && getIntro(debrief.id);
          if (intro) { intro.debrief[uid] = s.id; intro.feedback[uid] = r.feedback || ''; saveIntro(intro); }
        }).catch((err) => {
          console.error(`[call ${s.id.slice(0, 8)}] ${err.message}`);
          const u = getUser(uid);
          u.sessions.find((x) => x.id === s.id).status = 'failed';
          saveUser(u);
        });
      }
    }
    send({ type: 'ended', reason, learned: worthReading });
    ws.close();
  };

  const on = {
    ready: () => {
      if (s.ended || s.ready) return;
      s.ready = true;
      s.startedAt = Date.now();
      s.lastVoice = Date.now();
      bumpUsage(uid);
      send({ type: 'ready', maxSeconds: c.maxCallSeconds, simulated: c.fake });
      up.cue(CUE_GREET);
      s.tick = setInterval(() => {
        const elapsed = (Date.now() - s.startedAt) / 1000;
        if (elapsed >= c.maxCallSeconds) return end('time');
        if (!c.fake && Date.now() - s.lastVoice > c.idleSeconds * 1000) return end('idle');
        if (!s.wound && elapsed >= c.maxCallSeconds - 60) { s.wound = true; up.cue(CUE_WIND_DOWN); send({ type: 'winding' }); }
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

  ws.on('message', (data, isBinary) => {
    if (s.ended) return;
    if (!isBinary) {
      try { if (JSON.parse(data.toString()).type === 'end') end('user'); } catch {}
      return;
    }
    if (!s.ready) return;
    s.bytes += data.length;
    if (s.bytes > maxBytes) return end('limit');
    if (loudness(data) > 0.02) s.lastVoice = Date.now();
    up.sendAudio(data);
  });
  ws.on('close', () => end('disconnect'));
  ws.on('error', () => end('disconnect'));

  try {
    up = c.fake ? dialFake(on) : await dialVertex(c, systemPrompt(user, c.maxCallSeconds, { debrief: !!debrief }), on);
    if (s.ended) up.close();
  } catch (err) {
    console.error(`[call ${s.id.slice(0, 8)}] could not connect: ${err.message}`);
    end('connect');
  }
}
