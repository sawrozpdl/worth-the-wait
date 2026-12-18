/* Shared prototype behaviour for all four design directions.
   Each page defines window.WTW_DRAW(ctx, state) and optional window.WTW_COPY overrides. */
(() => {
  const C = Object.assign({
    name: 'Worth the Wait',
    lede: "No profile to fill in. No photos to swipe. Talk for a while, and you'll be introduced to one person when it's right.",
    start: 'Start talking',
    fine: "You'll be speaking with an AI. Calls are transcribed, never recorded.",
    captions: [
      'What does a good Sunday look like for you?',
      'Who do you call first when something goes well?',
      'What did your last relationship teach you?',
      'What would you never compromise on?'
    ],
    profileTitle: "Here's what I heard",
    learned: [
      'You recharge alone, then want company by evening.',
      'Family dinners matter more to you than career moves.',
      "You'd move cities for the right person, not for a job."
    ],
    status: "You're ready for matching. I have two more questions when you have five minutes.",
    pitchTitle: "I'd like you to meet someone",
    pitch: "They laugh at their own jokes before the punchline, and once moved countries for a friend. You both described the same Sunday. I think you'd talk for hours.",
    yesTitle: 'They said yes too',
    yes: "Your first call is ten minutes, voices only. $3 covers this introduction and your next one, and it's refunded if they don't show.",
    afterTitle: 'How was the call?',
    after: 'You talked for ten minutes. Photos unlock only if you both ask.',
    revealTitle: 'Meet Sam',
    reveal: 'Sam asked to see you too. You can call each other any time now.'
  }, window.WTW_COPY || {});

  const app = document.getElementById('app');
  app.innerHTML = `
  <div class="phone">
    <canvas id="viz" aria-hidden="true"></canvas>
    <nav class="proto" aria-label="Prototype screens">
      <a href="../index.html">All designs</a>
      <button data-go="arrive">Arrive</button>
      <button data-go="call">Call</button>
      <button data-go="profile">Profile</button>
      <button data-go="match">Match</button>
    </nav>

    <section class="screen" data-screen="arrive">
      <h1 class="mark">${C.name}</h1>
      <p class="lede">${C.lede}</p>
      <div class="actions"><button class="primary" data-go="call">${C.start}</button></div>
      <p class="fine">${C.fine}</p>
    </section>

    <section class="screen" data-screen="call">
      <p class="timer" aria-label="Call length">0:00</p>
      <p class="caption" aria-live="polite"></p>
      <div class="actions">
        <button class="primary" data-go="profile">End call</button>
        <button class="ghost" data-mic>Use my microphone</button>
      </div>
      <p class="fine micnote">Showing a simulated voice.</p>
    </section>

    <section class="screen" data-screen="profile">
      <h2>${C.profileTitle}</h2>
      <p class="strength"><b class="num">4</b> <span>of 10 profile strength</span></p>
      <ul class="learned">${C.learned.map(l => `<li>${l}</li>`).join('')}</ul>
      <p class="status">${C.status}</p>
      <label class="preview">Preview a deeper profile
        <input type="range" min="1" max="10" step="0.1" value="4">
      </label>
      <div class="actions">
        <button class="primary" data-go="match">Hear an introduction</button>
        <button class="ghost" data-go="call">Talk again</button>
      </div>
    </section>

    <section class="screen" data-screen="match">
      <div class="st" data-st="0">
        <h2>${C.pitchTitle}</h2><p>${C.pitch}</p>
        <div class="actions">
          <button class="primary" data-pitch="1">Yes, introduce us</button>
          <button class="ghost" data-go="profile">Not this time</button>
        </div>
      </div>
      <div class="st" data-st="1">
        <h2>${C.yesTitle}</h2><p>${C.yes}</p>
        <div class="actions"><button class="primary" data-pitch="2">Pay $3 and book the call</button></div>
      </div>
      <div class="st" data-st="2">
        <h2>${C.afterTitle}</h2><p>${C.after}</p>
        <div class="actions">
          <button class="primary" data-pitch="3">Reveal photos</button>
          <button class="ghost" data-go="profile">Keep looking</button>
        </div>
      </div>
      <div class="st" data-st="3">
        <h2>${C.revealTitle}</h2>
        <div class="photos"><span class="photo you">You</span><span class="photo them">Sam</span></div>
        <p>${C.reveal}</p>
        <div class="actions"><button class="ghost" data-reset>Start over</button></div>
      </div>
    </section>
  </div>`;

  const $ = (q) => app.querySelector(q);
  const $$ = (q) => [...app.querySelectorAll(q)];
  const canvas = $('#viz'), ctx = canvas.getContext('2d');
  const range = $('.preview input'), numEl = $('.num'), timerEl = $('.timer');
  const capEl = $('.caption'), noteEl = $('.micnote');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const S = { screen: 'arrive', pitch: 0, strength: 0, level: 0, t: 0, dt: 0, w: 0, h: 0 };
  const smv = {};
  S.sm = (k, target, rate = 0.08) => {
    if (!(k in smv)) smv[k] = target;
    smv[k] += (target - smv[k]) * rate;
    return smv[k];
  };

  let target = 1.5, callStart = 0, capIdx = -1;
  let analyser = null, buf = null, stream = null, audioCtx = null;

  function stopMic() {
    if (stream) stream.getTracks().forEach(t => t.stop());
    if (audioCtx) audioCtx.close();
    stream = analyser = audioCtx = null;
    noteEl.textContent = 'Showing a simulated voice.';
  }
  async function startMic() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
      buf = new Uint8Array(analyser.fftSize);
      noteEl.textContent = 'Listening to your microphone. Nothing is sent anywhere.';
    } catch (e) {
      stopMic();
      noteEl.textContent = 'Microphone unavailable. Showing a simulated voice.';
    }
  }

  function setPitch(n) {
    S.pitch = n;
    $$('.st').forEach(e => e.classList.toggle('on', +e.dataset.st === n));
  }
  function go(name) {
    S.screen = name;
    $$('.screen').forEach(e => e.classList.toggle('on', e.dataset.screen === name));
    $$('.proto button').forEach(b => b.setAttribute('aria-current', b.dataset.go === name));
    document.body.dataset.screen = name;
    if (name === 'call') { callStart = performance.now(); capIdx = -1; } else stopMic();
    if (name === 'arrive') target = 1.5;
    if (name === 'profile') { target = Math.max(target, 4); range.value = target; }
    if (name === 'match') { target = Math.max(target, 4); setPitch(0); }
  }

  app.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.go) go(b.dataset.go);
    else if (b.dataset.pitch) setPitch(+b.dataset.pitch);
    else if ('mic' in b.dataset) startMic();
    else if ('reset' in b.dataset) { target = 1.5; S.strength = 0; go('arrive'); }
  });
  range.addEventListener('input', () => { target = +range.value; });

  function readLevel() {
    if (reduce) return 0.15;
    if (analyser) {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      return Math.min(1, Math.sqrt(sum / buf.length) * 5);
    }
    const t = S.t;
    if (S.screen === 'call') {
      const talking = Math.sin(t * 0.55) > -0.25 ? 1 : 0.05;
      return Math.max(0, Math.abs(Math.sin(t * 2.3) * Math.sin(t * 5.1)) * 0.8 + 0.2 * Math.sin(t * 13)) * talking;
    }
    return 0.08 + 0.05 * Math.sin(t * 0.9);
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    S.dt = dt;
    S.t += dt * (reduce ? 0.2 : 1);
    S.level += (readLevel() - S.level) * 0.2;

    if (S.screen === 'call') {
      target = Math.min(4, target + dt * 0.06);
      const el = Math.floor((now - callStart) / 1000);
      timerEl.textContent = Math.floor(el / 60) + ':' + String(el % 60).padStart(2, '0');
      const idx = Math.floor(el / 6) % C.captions.length;
      if (idx !== capIdx) { capIdx = idx; capEl.textContent = C.captions[idx]; }
    }
    S.strength += (target - S.strength) * 0.05;
    const shown = String(Math.round(S.strength));
    if (numEl.textContent !== shown) numEl.textContent = shown;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    S.w = w; S.h = h;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (window.WTW_DRAW && w && h) window.WTW_DRAW(ctx, S);
    requestAnimationFrame(frame);
  }

  go('arrive');
  requestAnimationFrame(frame);
})();
