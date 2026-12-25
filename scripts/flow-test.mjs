// Walks two invited people through the whole stage-one flow against a simulated server:
// invite -> two calls each -> photo -> propose -> approve -> yes/yes -> pay -> call -> reveal.
// Needs its own data folder so it never touches real people:
//   DATA_DIR=/some/empty/dir FAKE_VOICE=1 INVITE_ONLY=1 DAILY_CALLS_TOTAL=50 MAX_CONCURRENT_CALLS=3 PORT=3100 node server.mjs
//   DATA_DIR=/some/empty/dir BASE=http://127.0.0.1:3100 node scripts/flow-test.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';

const base = process.env.BASE || 'http://127.0.0.1:3100';
if (!process.env.DATA_DIR) { console.error('Set DATA_DIR to the test server\'s data folder.'); process.exit(1); }
const env = { ...process.env, FAKE_VOICE: '1', BASE_URL: base };
const founder = (...a) => execFileSync('node', ['scripts/founder.mjs', ...a], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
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
function call(p, during) {
  return new Promise((done, fail) => {
    const ws = new WebSocket(base.replace('http', 'ws') + '/api/live?consent=1', { headers: { ...p.h, Origin: base } });
    ws.on('message', (data, bin) => {
      if (bin) return;
      const m = JSON.parse(data.toString());
      if (m.type === 'ready') during?.();
      if (m.type === 'ready') setTimeout(() => ws.send(JSON.stringify({ type: 'end' })), during ? 14000 : 16000);
      if (m.type === 'error') fail(new Error('call refused: ' + m.code));
      if (m.type === 'ended') setTimeout(done, 800);
    });
    ws.on('error', fail);
  });
}
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);

const file = (label) => { // the stored record, by the founder's label
  const dir = path.join(process.env.DATA_DIR, 'users');
  return fs.readdirSync(dir).map((f) => path.join(dir, f)).find((f) => JSON.parse(fs.readFileSync(f, 'utf8')).label === label);
};
const stored = (label) => JSON.parse(fs.readFileSync(file(label), 'utf8'));
const edit = (label, change) => { const u = stored(label); change(u); fs.writeFileSync(file(label), JSON.stringify(u)); };

const a = await join('flow-a'), b = await join('flow-b'), c = await join('flow-c');
check('an invited person is let in', (await a.me()).invited === true);
// Two calls each, side by side; meanwhile a third person deletes everything in the middle of a call.
await Promise.all([
  ...[a, b].map(async (p) => { await call(p); await call(p); }),
  call(c, () => fetch(base + '/api/me', { method: 'DELETE', headers: c.h })),
]);
check('deleting everything mid-call keeps nothing from that call', !file('flow-c') && fs.readdirSync(path.join(process.env.DATA_DIR, 'users')).length === 2);
let ma = await a.me();
check('two calls make a profile strong enough, but a photo is still needed', ma.needsPhoto && !ma.ready, JSON.stringify(ma));

// A write-up that failed, or was cut off by a restart, is finished later.
const old = new Date(Date.now() - 3600e3).toISOString();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const breakLast = (status, tries = 1) => edit('flow-a', (u) => { u.profile = null; u.strength = 0; u.ready = false; Object.assign(u.sessions.at(-1), { status, tries, triedAt: old }); });
breakLast('failed');
await a.me(); await wait(300);
check('a failed write-up is tried again when the app is opened', stored('flow-a').sessions.at(-1).status === 'done' && (await a.me()).strength > 4);
breakLast('processing');
await a.me(); await wait(300);
check('a write-up cut off by a restart is picked up again', stored('flow-a').sessions.at(-1).status === 'done');
breakLast('processing', 3);
ma = await a.me();
check('after three attempts it stops, and the person can still call', ma.lastFailed && ma.canCall && stored('flow-a').sessions.at(-1).status === 'failed');
const offline = execFileSync('node', ['scripts/founder.mjs', 'retry', 'flow-a'], { env: { ...env, FAKE_VOICE: '0', VERTEX_PROJECT: 'none', GOOGLE_APPLICATION_CREDENTIALS: '/nonexistent' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
check('a model failure keeps the transcript and says so', /failed/.test(offline) && stored('flow-a').sessions.at(-1).turns.length > 2, offline);
founder('retry', 'flow-a');
ma = await a.me();
check('the founder can retry by hand', ma.needsPhoto && !ma.lastFailed, JSON.stringify(ma));
edit('flow-a', (u) => { u.profile.flags.possible_minor = true; u.ready = false; });
ma = await a.me();
check('someone who may be under 18 cannot call', !ma.canCall && ma.blockedReason === 'adults' && /MAYBE UNDER 18/.test(founder('people')));
founder('adult', 'flow-a');
check('until the founder clears it', (await a.me()).canCall && stored('flow-a').ready);

check('a non-image upload is refused', (await a.post('/api/photo', 'hello', 'image/jpeg')).status === 415);
for (const p of [a, b]) await p.post('/api/photo', jpeg, 'image/jpeg');
ma = await a.me();
check('with a photo the person is ready', ma.ready && ma.photo && !ma.intro);

check('two women who both want to meet men are never paired', /0 pairs judged/.test(founder('propose')));
edit('flow-b', (u) => { u.profile.basics.gender.value = 'man'; u.profile.basics.seeking.value = 'women'; });
const out = founder('propose');
const id = (out.match(/\n([0-9a-f]{12})  proposed/) || [])[1];
check('the founder gets a proposal', !!id, out);
check('a proposal is invisible to members', !(await a.me()).intro);
const introFile = path.join(process.env.DATA_DIR, 'intros', id + '.json');
const clean = fs.readFileSync(introFile, 'utf8');
const refused = ['Alex would like you.', 'They live near Lisbon.', 'They are thirty-one.'].filter((bad) => {
  const i = JSON.parse(clean); i.pitch[i.a] = bad; fs.writeFileSync(introFile, JSON.stringify(i));
  try { founder('approve', id); return false; } catch { return true; }
});
fs.writeFileSync(introFile, clean);
check('a pitch with a name, city or exact age cannot be sent', refused.length === 3, refused.join(' '));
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
const left = stored('flow-a').credits;
check('one credit is left for the next introduction', left === 1, String(left));
await a.intro(id, 'done');
check('closing the introduction returns to the profile', !(await a.me()).intro);
await fetch(base + '/api/me', { method: 'DELETE', headers: b.h });
check('deleting your data signs you out', (await b.me()).invited === false);
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
