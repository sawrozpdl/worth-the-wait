// One process: the Next.js app plus the voice relay WebSocket at /api/live.
import { createServer } from 'node:http';
import next from 'next';
import { WebSocketServer } from 'ws';
import { handleLive, endAll } from './server/live.mjs';
import { cfg } from './server/config.mjs';
import { keepSending, mailOff } from './server/mail.mjs';
import { storageIs, listUsers } from './server/store.mjs';

const dev = process.env.NODE_ENV !== 'production';
const hostname = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT) || 3000;

const app = next({ dev, hostname, port });
await app.prepare();
await listUsers(); // fail now, not on the first visitor, if the storage cannot be reached
const handle = app.getRequestHandler();
const nextUpgrade = app.getUpgradeHandler();

const server = createServer((req, res) => handle(req, res));
const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

server.on('upgrade', (req, socket, head) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname === '/api/live') {
    wss.handleUpgrade(req, socket, head, (ws) => {
      handleLive(ws, req).catch((err) => { console.error(err); ws.close(); });
    });
  } else {
    nextUpgrade(req, socket, head);
  }
});

server.listen(port, hostname, () => {
  const c = cfg();
  console.log(`Worth the Wait on http://${hostname}:${port}`);
  console.log(`Storage: ${storageIs()}`);
  console.log(`Email: ${mailOff() ? `off, ${mailOff()}` : 'on'}`);
  if (!mailOff()) keepSending();
  console.log(c.fake
    ? 'Voice: SIMULATED (no Google calls, no cost). Set FAKE_VOICE=0 in .env.local for real calls.'
    : `Voice: REAL, billed to ${c.project}. Limits: ${c.maxCallSeconds}s per call, ${c.dailyPerUser} calls per person per day, ${c.dailyTotal} per day in total.`);
});

// A host stops the server on every deploy and gives it a few seconds. Save the calls in progress first;
// their write-up is picked up again when the person next opens the app.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, async () => {
    await Promise.race([endAll(), new Promise((r) => setTimeout(r, 8000))]);
    process.exit(0);
  });
}
