// Drives one simulated call through the running dev server and prints the resulting profile state.
// Refuses to run against real voice, so it can never spend money.
import { WebSocket } from 'ws';

const base = process.env.BASE || 'http://127.0.0.1:3000';
const first = await fetch(base + '/api/me');
const cookie = (first.headers.get('set-cookie') || '').split(';')[0];
const me = await first.json();
if (!me.simulated) { console.error('Server is using real voice. Set FAKE_VOICE=1 to run this.'); process.exit(1); }

const ws = new WebSocket(base.replace('http', 'ws') + '/api/live?consent=1', { headers: { Cookie: cookie, Origin: base } });
let audioBytes = 0;
const captions = [];
ws.on('message', (data, isBinary) => {
  if (isBinary) { audioBytes += data.length; return; }
  const m = JSON.parse(data.toString());
  if (m.type === 'caption') captions.push(`${m.who}: ${m.text}`);
  if (m.type === 'ready') setTimeout(() => ws.send(JSON.stringify({ type: 'end' })), 14000);
  if (m.type === 'error') { console.error('refused:', m.code); process.exit(1); }
  if (m.type === 'ended') {
    console.log(captions.join('\n'));
    console.log(`ended: ${m.reason}, learned: ${m.learned}, AI audio received: ${audioBytes} bytes`);
    setTimeout(async () => {
      console.log(await (await fetch(base + '/api/me', { headers: { Cookie: cookie } })).json());
      await fetch(base + '/api/me', { method: 'DELETE', headers: { Cookie: cookie } });
      process.exit(0);
    }, 1500);
  }
});
ws.on('error', (e) => { console.error(e.message); process.exit(1); });
