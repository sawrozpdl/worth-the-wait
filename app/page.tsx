'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Orb from './Orb';
import { startCall, type Call } from '../lib/voice';
import { inApp } from '../lib/webview';

type Intro = {
  id: string; phase: string; pitch?: string; decideBy?: string; payLink?: string;
  callAt?: string; callUrl?: string; name?: string;
};
type Me = {
  invited: boolean; closedRegion?: boolean; simulated: boolean; hasConsent: boolean; calls: number; strength: number; ready: boolean;
  needsPhoto: boolean; photo: boolean; photoLocked: boolean; missing: string[]; recap: string[]; processing: boolean; lastFailed: boolean;
  lastRefused: boolean; friendMode: boolean;  canCall: boolean; blockedReason: string | null; maxCallSeconds: number; intro: Intro | null; debriefDue: boolean;
};
type View = 'loading' | 'closed' | 'arrive' | 'consent' | 'call' | 'after' | 'profile' | 'intro' | 'browser' | 'report';

const PROBLEMS: Record<string, string> = {
  microphone: 'The microphone is blocked. Allow it in your browser settings, then start again.',
  connect: "The call couldn't connect, so nothing was used. Try again in a moment.",
  busy: 'Another call is in progress. Try again in a few minutes.',
  daily: "That's all the calls for today. Come back tomorrow.",
  budget: "You've used all your call time for now. We'll be in touch when there's someone to meet.",
  adults: 'This service is only for adults, and something you said made me unsure. If I got that wrong, tell the person who invited you.',
  processing: "I'm still writing up your last call. Give me a moment.",
  region: "We're not open where you are yet.",
  dropped: 'The call dropped. What you said before that was kept.',
  idle: "I couldn't hear anything for a while, so I ended the call.",
  photo: "I couldn't read that photo. Try a different one.",
  save: "That didn't save. Check your connection and try again.",
};
// How far apart the two orbs sit at each step of an introduction.
const APART: Record<string, number> = {
  pitch: 1, waiting: 0.85, pay: 0.7, waiting_pay: 0.7, scheduling: 0.6, call: 0.45,
  reveal_ask: 0.3, reveal_wait: 0.3, revealed: 0, passed: 1, unrevealed: 1, cancelled: 1, closed: 1,
};
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, {
  weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
}) : '');

/** Shrinks a chosen picture to a JPEG in the browser. Redrawing it also drops location data. */
async function toJpeg(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('encode'))), 'image/jpeg', 0.85));
}

export default function Home() {
  const [me, setMe] = useState<Me | null>(null);
  const [view, setView] = useState<View>('loading');
  const [caption, setCaption] = useState('');
  const [connected, setConnected] = useState(false);
  const [winding, setWinding] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState('');       // what to open in a real browser
  const [copied, setCopied] = useState(false);
  const [words, setWords] = useState('');     // a problem being reported
  const [thanks, setThanks] = useState(false);
  const [away, setAway] = useState(false);    // the server is not answering
  const call = useRef<Call | null>(null);
  const freshTurn = useRef(true);
  const picker = useRef<HTMLInputElement>(null);

  const home = (m: Me): View => (!m.invited ? 'closed' : m.intro ? 'intro' : m.processing ? 'after' : m.calls > 0 ? 'profile' : 'arrive');
  // Keeps asking until there is an answer, so one lost request never leaves anyone on a dead screen.
  const asking = useRef<Promise<Me> | null>(null);
  const load = useCallback(() => (asking.current ||= (async () => {
    for (let wait = 1500; ; wait = Math.min(wait * 2, 15000)) {
      const res = await fetch('/api/me', { cache: 'no-store' }).catch(() => null);
      const m: Me | null = res?.ok ? await res.json().catch(() => null) : null;
      if (m) { setAway(false); setMe(m); return m; }
      setAway(true);
      await new Promise((r) => setTimeout(r, wait));
    }
  })().finally(() => { asking.current = null; })), []);

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const token = (q.get('i') || '').replace(/[^\w-]/g, '');
    const cramped = inApp(navigator.userAgent) && !q.has('here');
    if (token && !cramped) { location.replace(`/i/${token}`); return; } // carried over from another app's browser
    load().then((m) => {
      if (cramped && !m.closedRegion && (token || (m.invited && m.calls === 0))) {
        setLink(token ? `${location.origin}/i/${token}` : location.origin);
        setView('browser');
      } else setView(home(m));
    });
  }, [load]);

  // After a call, wait for the write-up to finish.
  useEffect(() => {
    if (view !== 'after') return;
    let stop = false;
    const poll = async () => {
      const m = await load();
      if (stop) return;
      if (m.processing) setTimeout(poll, 1500); else setView(home(m));
    };
    poll();
    return () => { stop = true; };
  }, [view, load]);

  // A failed write-up is tried again when the app asks for news, so ask again shortly.
  const retrying = view === 'profile' && !!me?.lastFailed;
  useEffect(() => {
    if (!retrying) return;
    const id = setInterval(() => load().then((m) => { if (m.processing) setView(home(m)); }), 35000);
    return () => clearInterval(id);
  }, [retrying, load]);

  // While an introduction is waiting on the other person, look again now and then.
  useEffect(() => {
    if (view !== 'intro') return;
    const id = setInterval(() => load().then((m) => { if (!m.intro) setView(home(m)); }), 20000);
    return () => clearInterval(id);
  }, [view, load]);

  useEffect(() => {
    if (view !== 'call' || !connected) return;
    const started = Date.now();
    const id = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 500);
    return () => clearInterval(id);
  }, [view, connected]);

  useEffect(() => () => call.current?.end(), []);

  const begin = async () => {
    setProblem(''); setCaption(''); setConnected(false); setWinding(false); setElapsed(0);
    freshTurn.current = true;
    setView('call');
    try {
      call.current = await startCall({
        onReady: () => setConnected(true),
        onCaption: (who, text) => {
          if (who !== 'ai') return;
          setCaption((c) => (freshTurn.current ? text : c + text));
          freshTurn.current = false;
        },
        onTurn: () => { freshTurn.current = true; },
        onWinding: () => setWinding(true),
        onEnded: (reason) => {
          call.current = null;
          if (PROBLEMS[reason]) setProblem(PROBLEMS[reason]);
          setView('after');
        },
        onError: (code) => {
          call.current = null; setProblem(PROBLEMS[code] || PROBLEMS.connect);
          load().then((m) => setView(home(m)));
        },
      }, { withoutMic: !!me?.simulated && new URLSearchParams(location.search).has('nomic') });
    } catch { /* reported through onError */ }
  };

  const start = () => (me?.hasConsent ? begin() : setView('consent'));

  const forget = async () => {
    const res = await fetch('/api/me', { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) { setProblem('I couldn\u2019t confirm that everything was deleted. Please try again in a minute.'); return; }
    const m = await load();
    setProblem(''); setView(home(m));
  };

  const addPhoto = async (file?: File) => {
    if (!file) return;
    setBusy(true); setProblem('');
    try {
      const blob = await toJpeg(file).catch(() => null);
      if (!blob) { setProblem(PROBLEMS.photo); return; }
      const res = await fetch('/api/photo', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
      if (!res.ok) { setProblem(PROBLEMS.save); return; }
      await load();
    } finally { setBusy(false); if (picker.current) picker.current.value = ''; }
  };

  const act = async (action: 'answer' | 'reveal' | 'done', value?: 'yes' | 'no') => {
    if (!me?.intro) return;
    setBusy(true); setProblem('');
    try {
      const res = await fetch('/api/intro', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: me.intro.id, action, value }),
      });
      if (!res.ok && res.status !== 409) setProblem(PROBLEMS.save);
      setView(home(await load()));
    } catch { setProblem(PROBLEMS.save); } finally { setBusy(false); }
  };

  const send = async () => {
    setBusy(true); setProblem('');
    try {
      const res = await fetch('/api/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: words }) });
      if (!res.ok) { setProblem(PROBLEMS.save); return; }
      setWords(''); setThanks(true);
    } catch { setProblem(PROBLEMS.save); } finally { setBusy(false); }
  };
  const openReport = <button onClick={() => { setProblem(''); setThanks(false); setView('report'); }}>Report a problem</button>;

  // Long text on a short phone reaches up over the orb; dim it so the words stay readable.
  const [crowded, setCrowded] = useState(false);
  useEffect(() => {
    const look = () => {
      const top = document.querySelector('.screen > *'), all = document.querySelector('.phone');
      if (top && all) setCrowded(top.getBoundingClientRect().top - all.getBoundingClientRect().top < all.clientHeight * 0.28);
    };
    look();
    window.addEventListener('resize', look);
    return () => window.removeEventListener('resize', look);
  });

  const level = useCallback(() => call.current?.level() ?? 0.08, []);
  const blocked = me && !me.canCall ? PROBLEMS[me.blockedReason || ''] : '';
  const intro = me?.intro || null;
  const debrief = (
    <button className="ghost" onClick={begin} disabled={!me?.canCall}>Tell me how it went</button>
  );

  return (
    <main className={crowded ? 'phone crowded' : 'phone'}>
      <Orb
        level={level} strength={me?.strength ?? 0}
        small={view === 'profile' || view === 'report' || view === 'consent' || view === 'intro'}
        pair={view === 'intro' && intro ? APART[intro.phase] ?? 1 : undefined}
      />

      {view === 'loading' && away && (
        <div className="screen"><p className="notice" role="status">I can&rsquo;t connect right now. I&rsquo;ll keep trying.</p></div>
      )}

      {view === 'closed' && (
        <section className="screen">
          <h1>Worth the Wait</h1>
          <p>{me?.closedRegion
            ? 'We\u2019re not open where you are yet. For now we can\u2019t take people in the European Union, its neighbours in the EEA, or the United Kingdom. Nothing about you has been kept.'
            : 'We\u2019re starting with a small group, by invitation. If you were sent a link, open that link on this phone to begin.'}</p>
          <p className="fine"><a href="/privacy">Privacy</a> {'\u00a0'} <a href="/terms">Terms</a></p>
        </section>
      )}

      {view === 'browser' && (
        <section className="screen">
          <h2>Open this in your own browser</h2>
          <p>You&rsquo;re inside another app, where the microphone often doesn&rsquo;t work. Copy the link, then paste it into Safari or Chrome.</p>
          <div className="actions">
            <button className="primary" onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copied' : 'Copy the link'}</button>
            <button className="ghost" onClick={() => { const u = new URL(link); u.searchParams.set('here', '1'); location.assign(u.toString()); }}>Carry on here</button>
          </div>
          <p className="fine link">{link}</p>
        </section>
      )}

      {view === 'report' && (
        <section className="screen">
          {thanks ? (<>
            <h2>Thank you for telling me</h2>
            <p>The person who runs this will read it. Nobody else is told.</p>
            <div className="actions"><button className="primary" onClick={() => me && setView(home(me))}>Okay</button></div>
          </>) : (<>
            <h2>What happened?</h2>
            <label htmlFor="words">The person who runs this will read what you write. The person you were introduced to isn&rsquo;t told.</label>
            <textarea id="words" rows={5} maxLength={2000} value={words} onChange={(e) => setWords(e.target.value)} />
            {problem && <p className="notice" role="status">{problem}</p>}
            <div className="actions">
              <button className="primary" onClick={send} disabled={busy || !words.trim()}>{busy ? 'Sending' : 'Send'}</button>
              <button className="ghost" onClick={() => { setProblem(''); if (me) setView(home(me)); }}>Not now</button>
            </div>
            <p className="fine">If you&rsquo;re in danger, call your local emergency number first.</p>
          </>)}
        </section>
      )}

      {view === 'arrive' && (
        <section className="screen">
          <h1>Worth the Wait</h1>
          <p>No profile to fill in. No photos to swipe. Talk for a while, and you&rsquo;ll be introduced to one person when it&rsquo;s right.</p>
          {(problem || blocked) && <p className="notice" role="status">{problem || blocked}</p>}
          <div className="actions"><button className="primary" onClick={start} disabled={!me?.canCall}>Start talking</button></div>
          <p className="fine">You&rsquo;ll be speaking with an AI.{me?.simulated ? ' This is a simulated call: no real voice, no cost.' : ''}</p>
        </section>
      )}

      {view === 'consent' && (
        <section className="screen">
          <h2>Before we start</h2>
          <ul className="consent">
            <li>You&rsquo;ll be talking to an AI, not a person.</li>
            <li>Your words are written down to build your profile. We don&rsquo;t record or keep the sound.</li>
            <li>The person who runs this reads what you said, to choose who you meet.</li>
            <li>This is for adults only.</li>
          </ul>
          <div className="actions">
            <button className="primary" onClick={begin}>I&rsquo;m 18 or older, start the call</button>
            <button className="ghost" onClick={() => me && setView(home(me))}>Not now</button>
          </div>
          <p className="fine">Starting the call means you agree to the <a href="/terms" target="_blank">terms</a>. Here is <a href="/privacy" target="_blank">what happens to what you say</a>.</p>
        </section>
      )}

      {view === 'call' && (
        <section className="screen">
          <p className="timer" role="timer">{connected ? clock(elapsed) : 'Connecting'}{winding ? ', about a minute left' : ''}</p>
          <p className={caption ? 'caption' : 'caption quiet'} aria-live="polite">{caption || (connected ? 'Listening' : '')}</p>
          <div className="actions"><button className="primary" onClick={() => call.current?.end()}>End call</button></div>
        </section>
      )}

      {view === 'after' && (
        <section className="screen">
          <h2>Writing down what I heard</h2>
          <p className="status" role="status">This can take up to half a minute.</p>
        </section>
      )}

      {view === 'profile' && me && (
        <section className="screen">
          <h2>{me.recap.length ? 'Here\u2019s what I heard' : 'We\u2019ve barely started'}</h2>
          {me.strength > 0 && <p className="strength"><b>{Math.floor(me.strength)}</b> <span>of 10 profile strength</span></p>}
          {me.recap.length > 0 && <ul className="learned">{me.recap.map((r) => <li key={r}>{r}</li>)}</ul>}
          {me.blockedReason !== 'adults' && <p className="status">
            {me.ready
              ? 'You\u2019re ready for matching. The more we talk, the better I can choose.'
              : me.needsPhoto
                ? 'One last thing before I can look for someone: a photo of you. Nobody sees it until you\u2019ve talked to them and you both agree.'
                : me.friendMode
                  ? 'It sounds like you\u2019re looking for friends. For now I only introduce people who want a relationship, so I\u2019ll hold on to this until I can do more.'
                : me.missing.length
                  ? `Before I can look for someone, I still need to know ${me.missing.slice(0, 2).join(' and ')}.`
                  : me.lastRefused ? 'You said no to being transcribed, so I kept nothing from that call. You can start again if you change your mind.'
                  : me.recap.length ? 'A little more conversation and I can start looking for someone.' : 'That call was too short for me to learn much. Call again when you have a few minutes.'}
          </p>}
          {(problem || blocked || me.lastFailed) && (
            <p className="notice" role="status">{problem || blocked || 'I couldn\u2019t write up your last call. It\u2019s saved, and I\u2019ll try again.'}</p>
          )}
          <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => addPhoto(e.target.files?.[0])} />
          <div className="actions">
            {me.needsPhoto && <button className="primary" onClick={() => picker.current?.click()} disabled={busy}>{busy ? 'Saving' : 'Add a photo'}</button>}
            <button className={me.needsPhoto ? 'ghost' : 'primary'} onClick={start} disabled={!me.canCall}>Talk again</button>
            {intro && <button className="ghost" onClick={() => setView('intro')}>Your introduction</button>}
          </div>
          <p className="fine">
            {me.photo && !me.photoLocked && <><button onClick={() => picker.current?.click()} disabled={busy}>Change my photo</button>{' \u00a0 '}</>}
            <button onClick={forget}>Delete everything I&rsquo;ve told you</button>{' \u00a0 '}{openReport}{' \u00a0 '}<a href="/privacy" target="_blank">Privacy</a>
          </p>
        </section>
      )}

      {view === 'intro' && me && intro && (
        <section className="screen">
          {intro.phase === 'pitch' && (<>
            <h2>I&rsquo;d like you to meet someone</h2>
            <p className="pitch">{intro.pitch}</p>
            <div className="actions">
              <button className="primary" onClick={() => act('answer', 'yes')} disabled={busy}>Yes, introduce us</button>
              <button className="ghost" onClick={() => act('answer', 'no')} disabled={busy}>Not this one</button>
            </div>
            <p className="fine">They&rsquo;re hearing about you too. If you both say yes, you&rsquo;ll talk for ten minutes before either of you sees a photo. Decide by {when(intro.decideBy)}.</p>
          </>)}
          {intro.phase === 'waiting' && (<>
            <h2>You said yes</h2>
            <p>I&rsquo;m waiting to hear from them. You&rsquo;ll know within two days.</p>
          </>)}
          {intro.phase === 'passed' && (<>
            <h2>Not this time</h2>
            <p>It wasn&rsquo;t a yes on both sides, so this one stops here. I&rsquo;ll keep looking.</p>
            <div className="actions"><button className="primary" onClick={() => act('done')} disabled={busy}>Okay</button></div>
          </>)}
          {intro.phase === 'pay' && (<>
            <h2>You both said yes</h2>
            <p>The introduction is $3, which covers this one and your next. If the call doesn&rsquo;t happen, you get it back.</p>
            {intro.payLink
              ? <div className="actions"><a className="primary" href={intro.payLink} target="_blank" rel="noopener noreferrer">Pay $3</a></div>
              : <p className="status">I&rsquo;ll send you the payment details shortly.</p>}
            <p className="fine">After you pay, it can take a little while to show up here.</p>
          </>)}
          {intro.phase === 'waiting_pay' && (<>
            <h2>You&rsquo;re all set</h2>
            <p>Once they&rsquo;ve confirmed too, I&rsquo;ll arrange your call.</p>
          </>)}
          {intro.phase === 'scheduling' && (<>
            <h2>Finding a time</h2>
            <p>You&rsquo;re both in. I&rsquo;m arranging your call, and the time will appear here.</p>
          </>)}
          {intro.phase === 'call' && (<>
            <h2>Your call</h2>
            <p>{when(intro.callAt)}, your time. Ten minutes, voices only. Keep your camera off; photos come later, if you both want.</p>
            <div className="actions"><a className="primary" href={intro.callUrl} target="_blank" rel="noopener noreferrer">Join the call</a></div>
            <p className="fine">Leave out your surname, address and workplace for now. You can hang up at any time, without a reason. <a href="/safety" target="_blank">Staying safe</a></p>
          </>)}
          {intro.phase === 'reveal_ask' && (<>
            <h2>Would you like to see each other?</h2>
            <p>Photos and first names appear only if you both say yes. If you don&rsquo;t both say yes, neither of you is told what the other chose. Answer by {when(intro.decideBy)}.</p>
            <div className="actions">
              <button className="primary" onClick={() => act('reveal', 'yes')} disabled={busy}>Yes, reveal</button>
              <button className="ghost" onClick={() => act('reveal', 'no')} disabled={busy}>No thanks</button>
            </div>
          </>)}
          {intro.phase === 'reveal_wait' && (<>
            <h2>You said yes to revealing</h2>
            <p>I&rsquo;m waiting for their answer.</p>
            <div className="actions">{me.debriefDue && debrief}</div>
          </>)}
          {intro.phase === 'unrevealed' && (<>
            <h2>It stays as it was</h2>
            <p>You didn&rsquo;t both choose to reveal, so nothing is shown. Telling me how the call went helps me choose better next time.</p>
            <div className="actions">
              <button className="primary" onClick={() => act('done')} disabled={busy}>Okay</button>
              {me.debriefDue && debrief}
            </div>
          </>)}
          {intro.phase === 'revealed' && (<>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="face" src={`/api/photo?intro=${intro.id}`} alt={intro.name ? `Photo of ${intro.name}` : 'Their photo'} />
            <h2>{intro.name ? `This is ${intro.name}` : 'Here they are'}</h2>
            <p>You both said yes. The same call link still works if you&rsquo;d like to talk again.</p>
            <div className="actions">
              <a className="primary" href={intro.callUrl} target="_blank" rel="noopener noreferrer">Open the call link</a>
              {me.debriefDue && debrief}
            </div>
            <p className="fine"><button onClick={() => act('done')} disabled={busy}>Close this introduction</button></p>
          </>)}
          {intro.phase === 'cancelled' && (<>
            <h2>This one didn&rsquo;t go ahead</h2>
            <p>The call didn&rsquo;t happen. If you paid, it&rsquo;s back as credit for your next introduction.</p>
            <div className="actions"><button className="primary" onClick={() => act('done')} disabled={busy}>Okay</button></div>
          </>)}
          {intro.phase === 'closed' && (<>
            <h2>This introduction has ended</h2>
            <p>There&rsquo;s nothing more you need to do. I&rsquo;ll keep looking.</p>
            <div className="actions"><button className="primary" onClick={() => act('done')} disabled={busy}>Okay</button></div>
          </>)}
          {problem && <p className="notice" role="status">{problem}</p>}
          <p className="fine">
            {!['pitch', 'revealed'].includes(intro.phase) && <><button onClick={() => setView('profile')}>My profile</button>{' \u00a0 '}</>}
            {openReport}
          </p>
        </section>
      )}
    </main>
  );
}
