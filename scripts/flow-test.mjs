// Walks two invited people through the whole stage-one flow against a simulated server:
// invite -> two calls each -> photo -> propose -> approve -> yes/yes -> pay -> call -> reveal.
// Needs its own data folder so it never touches real people:
//   DATA_DIR=/some/empty/dir FAKE_VOICE=1 INVITE_ONLY=1 DAILY_CALLS_TOTAL=50 PORT=3100 node server.mjs
//   DATA_DIR=/some/empty/dir BASE=http://127.0.0.1:3100 node scripts/flow-test.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';

const base = process.env.BASE || 'http://127.0.0.1:3100';
if (!process.env.DATA_DIR) { console.error('Set DATA_DIR to the test server\'s data folder.'); process.exit(1); }
const env = { ...process.env, FAKE_VOICE: '1', BASE_URL: base };
const founder = (...a) => execFileSync('node', ['scripts/founder.mjs', ...a], { env, encoding: 'utf8' });
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : '  ' + detail}`); if (!ok) failed++; };

const anon = await (await fetch(base + '/api/me')).json();
if (!anon.simulated) { console.error('Server is using real voice. Refusing to run.'); process.exit(1); }
check('a stranger is turned away when invite-only', anon.invited === false, JSON.stringify(anon));

async function join(label) {
  const link = founder('invite', label).match(/http\S+/)[0];
  const res = await fetch(link, { redirect: 'manual' });
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  const h = { Cookie: cookie };
  return {
    label, h,
    me: async () => (await fetch(base + '/api/me', { headers: h })).json(),
    post: (path, body, type = 'application/json') => fetch(base + path, { method: 'POST', headers: { ...h, 'Content-Type': type }, body }),
    intro: (id, action, value) => fetch(base + '/api/intro', { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action, value }) }),
  };
}
function call(p) {
  return new Promise((done, fail) => {
    const ws = new WebSocket(base.replace('http', 'ws') + '/api/live?consent=1', { headers: { ...p.h, Origin: base } });
    ws.on('message', (data, bin) => {
      if (bin) return;
      const m = JSON.parse(data.toString());
      if (m.type === 'ready') setTimeout(() => ws.send(JSON.stringify({ type: 'end' })), 16000);
      if (m.type === 'error') fail(new Error('call refused: ' + m.code));
      if (m.type === 'ended') setTimeout(done, 800);
    });
    ws.on('error', fail);
  });
}
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);

const a = await join('flow-a'), b = await join('flow-b');
check('an invited person is let in', (await a.me()).invited === true);
for (const p of [a, b]) { await call(p); await call(p); }
let ma = await a.me();
check('two calls make a profile strong enough, but a photo is still needed', ma.needsPhoto && !ma.ready, JSON.stringify(ma));
check('a non-image upload is refused', (await a.post('/api/photo', 'hello', 'image/jpeg')).status === 415);
for (const p of [a, b]) await p.post('/api/photo', jpeg, 'image/jpeg');
ma = await a.me();
check('with a photo the person is ready', ma.ready && ma.photo && !ma.intro);

const out = founder('propose');
const id = (out.match(/\n([0-9a-f]{12})  proposed/) || [])[1];
check('the founder gets a proposal', !!id, out);
check('a proposal is invisible to members', !(await a.me()).intro);
founder('approve', id);
ma = await a.me(); let mb = await b.me();
check('both people see a pitch', ma.intro?.phase === 'pitch' && mb.intro?.phase === 'pitch' && ma.intro.pitch.length > 40);
check('each reads a different pitch, with no name in it', ma.intro.pitch !== mb.intro.pitch && !('name' in ma.intro));
check('no photo before reveal', (await fetch(`${base}/api/photo?intro=${id}`, { headers: a.h })).status === 404);
await a.intro(id, 'answer', 'yes');
check('after one yes, that person waits', (await a.me()).intro.phase === 'waiting');
await b.intro(id, 'answer', 'yes');
check('after two, both are asked to pay', (await a.me()).intro.phase === 'pay' && (await b.me()).intro.phase === 'pay');
founder('credit', 'flow-a');
check('one paid: waiting for the other', (await a.me()).intro.phase === 'waiting_pay');
founder('credit', 'flow-b');
check('both paid: scheduling', (await b.me()).intro.phase === 'scheduling');
founder('schedule', id, 'https://meet.example.com/abc', new Date(Date.now() + 3600e3).toISOString());
ma = await a.me();
check('the call time and link appear', ma.intro.phase === 'call' && ma.intro.callUrl === 'https://meet.example.com/abc');
founder('schedule', id, 'https://meet.example.com/abc', new Date(Date.now() - 20 * 60e3).toISOString());
ma = await a.me();
check('after the call, each is asked about revealing and a debrief is due', ma.intro.phase === 'reveal_ask' && ma.debriefDue);
await a.intro(id, 'reveal', 'yes');
check('one yes reveals nothing', (await a.me()).intro.phase === 'reveal_wait'
  && (await fetch(`${base}/api/photo?intro=${id}`, { headers: a.h })).status === 404);
await b.intro(id, 'reveal', 'yes');
ma = await a.me();
const photo = await fetch(`${base}/api/photo?intro=${id}`, { headers: a.h });
check('two yeses reveal the photo and first name', ma.intro.phase === 'revealed' && !!ma.intro.name && photo.status === 200
  && Buffer.from(await photo.arrayBuffer()).equals(jpeg), JSON.stringify(ma.intro));
await call(a);
check('talking to the matchmaker afterwards counts as the debrief', (await a.me()).debriefDue === false);
const left = fs.readdirSync(path.join(process.env.DATA_DIR, 'users'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, 'users', f), 'utf8'))).find((u) => u.label === 'flow-a')?.credits;
check('one credit is left for the next introduction', left === 1, String(left));
await a.intro(id, 'done');
check('closing the introduction returns to the profile', !(await a.me()).intro);
await fetch(base + '/api/me', { method: 'DELETE', headers: b.h });
check('deleting your data signs you out', (await b.me()).invited === false);
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
