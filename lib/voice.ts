// Browser side of a call: microphone up, AI voice down, and a loudness reading for the orb.

export type CallHandlers = {
  onReady: (maxSeconds: number) => void;
  onCaption: (who: 'ai' | 'you', text: string) => void;
  onTurn: () => void;
  onWinding: () => void;
  onEnded: (reason: string, learned: boolean) => void;
  onError: (code: string) => void;
};
export type Call = { end: () => void; level: () => number };

function loudness(an: AnalyserNode, buf: Uint8Array<ArrayBuffer>) {
  an.getByteTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
  return Math.min(1, Math.sqrt(sum / buf.length) * 4);
}

export async function startCall(h: CallHandlers, opts: { withoutMic?: boolean } = {}): Promise<Call> {
  const Ctx: typeof AudioContext = window.AudioContext || (window as any).webkitAudioContext;
  const ctx = new Ctx();
  await ctx.resume();

  let stream: MediaStream | null = null;
  let micAn: AnalyserNode | null = null;
  let node: AudioWorkletNode | null = null;
  if (!opts.withoutMic) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch {
      ctx.close();
      h.onError('microphone');
      throw new Error('microphone');
    }
    await ctx.audioWorklet.addModule('/capture-worklet.js');
    const src = ctx.createMediaStreamSource(stream);
    micAn = ctx.createAnalyser(); micAn.fftSize = 512;
    src.connect(micAn);
    node = new AudioWorkletNode(ctx, 'capture');
    src.connect(node);
  }

  const outAn = ctx.createAnalyser(); outAn.fftSize = 512;
  outAn.connect(ctx.destination);
  const buf = new Uint8Array(new ArrayBuffer(512));
  let nextAt = 0;
  let playing: AudioBufferSourceNode[] = [];

  const play = (data: ArrayBuffer) => {
    const pcm = new Int16Array(data);
    const audio = ctx.createBuffer(1, pcm.length, 24000);
    const ch = audio.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
    const src = ctx.createBufferSource();
    src.buffer = audio;
    src.connect(outAn);
    nextAt = Math.max(nextAt, ctx.currentTime + 0.06);
    src.start(nextAt);
    nextAt += audio.duration;
    playing.push(src);
    src.onended = () => { playing = playing.filter((p) => p !== src); };
  };
  const hush = () => {
    playing.forEach((p) => { try { p.stop(); } catch {} });
    playing = [];
    nextAt = 0;
  };

  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/api/live?consent=1`);
  ws.binaryType = 'arraybuffer';
  let ready = false, done = false;

  const cleanup = () => {
    if (done) return;
    done = true;
    hush();
    stream?.getTracks().forEach((t) => t.stop());
    node?.disconnect();
    ctx.close().catch(() => {});
  };

  if (node) node.port.onmessage = (e) => { if (ready && ws.readyState === 1) ws.send(e.data); };

  let finished = false;
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') return play(e.data);
    const m = JSON.parse(e.data);
    if (m.type === 'ready') { ready = true; h.onReady(m.maxSeconds); }
    else if (m.type === 'caption') h.onCaption(m.who, m.text);
    else if (m.type === 'turn') h.onTurn();
    else if (m.type === 'interrupted') hush();
    else if (m.type === 'winding') h.onWinding();
    else if (m.type === 'ended') { finished = true; cleanup(); h.onEnded(m.reason, !!m.learned); }
    else if (m.type === 'error') { finished = true; cleanup(); h.onError(m.code); }
  };
  ws.onclose = () => { if (!finished) { finished = true; cleanup(); ready ? h.onEnded('dropped', false) : h.onError('connect'); } };

  return {
    end: () => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'end' })); else ws.close(); },
    level: () => (done ? 0 : Math.max(loudness(outAn, buf), micAn ? loudness(micAn, buf) : 0)),
  };
}
