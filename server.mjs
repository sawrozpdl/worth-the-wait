// One process: the Next.js app plus the voice relay WebSocket at /api/live.
import { createServer } from 'node:http';
import next from 'next';
import { WebSocketServer } from 'ws';
import { handleLive } from './server/live.mjs';
import { cfg } from './server/config.mjs';

const dev = process.env.NODE_ENV !== 'production';
const hostname = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT) || 3000;

const app = next({ dev, hostname, port });
await app.prepare();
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
  console.log(c.fake
    ? 'Voice: SIMULATED (no Google calls, no cost). Set FAKE_VOICE=0 in .env.local for real calls.'
    : `Voice: REAL, billed to ${c.project}. Limits: ${c.maxCallSeconds}s per call, ${c.dailyPerUser} calls per person per day, ${c.dailyTotal} per day in total.`);
});
