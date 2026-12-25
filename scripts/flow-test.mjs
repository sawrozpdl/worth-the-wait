// Walks two invited people through the whole stage-one flow against a simulated server:
// invite -> two calls each -> photo -> propose -> approve -> yes/yes -> pay -> call -> reveal.
// Needs its own data folder, or its own empty database, so it never touches real people:
//   DATA_DIR=/some/empty/dir FAKE_VOICE=1 INVITE_ONLY=1 DAILY_CALLS_TOTAL=50 MAX_CONCURRENT_CALLS=3 COUNTRY_HEADER=x-test-country PORT=3100 node server.mjs
//   DATA_DIR=/some/empty/dir BASE=http://127.0.0.1:3100 node scripts/flow-test.mjs
// For Postgres, give both commands DATABASE_URL=postgres://.../an_empty_database as well.
import { execFileSync } from 'node:child_process';
import { WebSocket } from 'ws';
import { listUsers, saveUser, exclusive, storageIs } from '../server/store.mjs';
import { getIntro, saveIntro } from '../server/intros.mjs';
import { listReports } from '../server/reports.mjs';

const base = process.env.BASE || 'http://127.0.0.1:3100';
if (!process.env.DATA_DIR && !process.env.DATABASE_URL) { console.error('Set DATA_DIR or DATABASE_URL to what the test server uses.'); process.exit(1); }
if ((await listUsers()).length) { console.error(`There are already people in ${storageIs()}. Refusing to run.`); process.exit(1); }
console.log(`Testing with ${storageIs()}`);
const env = { ...process.env, FAKE_VOICE: '1', BASE_URL: base };
const founder = (...a) => execFileSync('node', ['scripts/founder.mjs', ...a], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : '  ' + detail}`); if (!ok) failed++; };

const from = (country) => ({ 'x-test-country': country });
const anon = await (await fetch(base + '/api/me', { headers: from('US') })).json();
if (!anon.simulated) { console.error('Server is using real voice. Refusing to run.'); process.exit(1); }
check('a stranger is turned away when invite-only', anon.invited === false, JSON.stringify(anon));

for (const [country, closed] of [['FR', true], ['GB', true], ['NO', true], ['', true], ['US', false], ['NP', false]]) {
  const m = await (await fetch(base + '/api/me', { headers: from(country) })).json();
  if (!!m.closedRegion !== closed) check(`region ${country || 'unknown'} is ${closed ? 'closed' : 'open'}`, false, JSON.stringify(m));
}
{
  const link = founder('invite', 'flow-region').match(/http\S+/)[0];
  const open = (h, url = link) => fetch(url, { redirect: 'manual', headers: h });
  check('an invite opened in a closed region signs nobody in', !(await open(from('DE'))).headers.get('set-cookie'));
  const insta = { ...from('US'), 'User-Agent': 'Mozilla/5.0 (iPhone) Instagram 300.0' };
  const handed = await open(insta);
  check('inside another app the invite is carried over, not used up', !handed.headers.get('set-cookie') && handed.headers.get('location').endsWith('/?i=' + link.split('/i/')[1]));
  check('unless they choose to stay there', /wtw_uid=/.test((await open(insta, link + '?here=1')).headers.get('set-cookie') || ''));
}

async function join(label) {
  const link = founder('invite', label).match(/http\S+/)[0];
  const res = await fetch(link, { redirect: 'manual', headers: from('US') });
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  const h = { Cookie: cookie, ...from('US') };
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
{
  const first = founder('invite', 'flow-region', 'two', 'someone@example.org').match(/http\S+/)[0];
  const second = founder('link', 'flow-region two').match(/http\S+/)[0];
  const signsIn = async (link) => /wtw_uid=/.test((await fetch(link, { redirect: 'manual', headers: from('US') })).headers.get('set-cookie') || '');
  check('a replaced invite link stops working, and the new one works', !(await signsIn(first)) && (await signsIn(second)));
  const kept = (await listUsers()).find((u) => u.label === 'flow-region two');
  check('an address given with the invite is kept apart from the note', kept?.email === 'someone@example.org');
  founder('email', 'flow-region two', 'none');
  check('and can be taken away', (await listUsers()).find((u) => u.label === 'flow-region two').email === '');
}
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);

const stored = async (label) => (await listUsers()).find((u) => u.label === label); // by the founder's label
const edit = (label, change) => exclusive(async () => { const u = await stored(label); change(u); await saveUser(u); });

const a = await join('flow-a'), b = await join('flow-b'), c = await join('flow-c');
check('an invited person is let in', (await a.me()).invited === true);
// Two calls each, side by side; meanwhile a third person deletes everything in the middle of a call.
await Promise.all([
  ...[a, b].map(async (p) => { await call(p); await call(p); }),
  call(c, () => fetch(base + '/api/me', { method: 'DELETE', headers: c.h })),
]);
check('deleting everything mid-call keeps nothing from that call', !(await stored('flow-c')) && (await listUsers()).length === 4);
let ma = await a.me();
check('two calls make a profile strong enough, but a photo is still needed', ma.needsPhoto && !ma.ready, JSON.stringify(ma));

// A write-up that failed, or was cut off by a restart, is finished later.
const old = new Date(Date.now() - 3600e3).toISOString();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const breakLast = (status, tries = 1) => edit('flow-a', (u) => { u.profile = null; u.strength = 0; u.ready = false; Object.assign(u.sessions.at(-1), { status, tries, triedAt: old }); });
await breakLast('failed');
await a.me(); await wait(300);
check('a failed write-up is tried again when the app is opened', (await stored('flow-a')).sessions.at(-1).status === 'done' && (await a.me()).strength > 4);
await breakLast('processing');
await a.me(); await wait(300);
check('a write-up cut off by a restart is picked up again', (await stored('flow-a')).sessions.at(-1).status === 'done');
await breakLast('processing', 3);
ma = await a.me();
check('after three attempts it stops, and the person can still call', ma.lastFailed && ma.canCall && (await stored('flow-a')).sessions.at(-1).status === 'failed');
const offline = execFileSync('node', ['scripts/founder.mjs', 'retry', 'flow-a'], { env: { ...env, FAKE_VOICE: '0', VERTEX_PROJECT: 'none', GOOGLE_APPLICATION_CREDENTIALS: '/nonexistent' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
check('a model failure keeps the transcript and says so', /failed/.test(offline) && (await stored('flow-a')).sessions.at(-1).turns.length > 2, offline);
founder('retry', 'flow-a');
ma = await a.me();
check('the founder can retry by hand', ma.needsPhoto && !ma.lastFailed, JSON.stringify(ma));
await edit('flow-a', (u) => { u.profile.flags.possible_minor = true; u.ready = false; });
ma = await a.me();
check('someone who may be under 18 cannot call', !ma.canCall && ma.blockedReason === 'adults' && /MAYBE UNDER 18/.test(founder('people')));
founder('adult', 'flow-a');
check('until the founder clears it', (await a.me()).canCall && (await stored('flow-a')).ready);

check('a non-image upload is refused', (await a.post('/api/photo', 'hello', 'image/jpeg')).status === 415);
for (const p of [a, b]) await p.post('/api/photo', jpeg, 'image/jpeg');
ma = await a.me();
check('with a photo the person is ready, and later calls are shorter', ma.ready && ma.photo && !ma.intro && ma.maxCallSeconds === 300, JSON.stringify(ma));
check('a member who travels keeps access', (await (await fetch(base + '/api/me', { headers: { ...a.h, ...from('FR') } })).json()).ready === true);

check('two women who both want to meet men are never paired', /0 pairs judged/.test(founder('propose')));
await edit('flow-b', (u) => { u.profile.basics.gender.value = 'man'; u.profile.basics.seeking.value = 'women'; });
const out = founder('propose');
const id = (out.match(/\n([0-9a-f]{12})  proposed/) || [])[1];
check('the founder gets a proposal', !!id, out);
check('a proposal is invisible to members', !(await a.me()).intro);
const approves = () => { try { founder('approve', id); return true; } catch { return false; } };
check('nothing is sent until the founder has looked at both photos', !approves());
founder('photo', 'flow-a'); founder('photo', 'flow-b');
const clean = await getIntro(id);
const refused = [];
for (const bad of ['Alex would like you.', 'They live near Lisbon.', 'They are thirty-one.']) {
  await saveIntro({ ...clean, pitch: { ...clean.pitch, [clean.a]: bad } });
  if (!approves()) refused.push(bad);
}
await saveIntro(clean);
check('a pitch with a name, city or exact age cannot be sent', refused.length === 3, refused.join(' '));
founder('approve', id);
ma = await a.me(); let mb = await b.me();
check('both people see a pitch', ma.intro?.phase === 'pitch' && mb.intro?.phase === 'pitch' && ma.intro.pitch.length > 40);
check('each reads a different pitch, with no name in it', ma.intro.pitch !== mb.intro.pitch && !('name' in ma.intro));
check('no photo before reveal', (await fetch(`${base}/api/photo?intro=${id}`, { headers: a.h })).status === 404);
check('the photo cannot be swapped once an introduction is sent', (await a.post('/api/photo', jpeg, 'image/jpeg')).status === 409);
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
const scheduled = await getIntro(id);
await saveIntro({ ...scheduled, call: { ...scheduled.call, at: new Date(Date.now() - 4 * 86400e3).toISOString() } });
check('an unanswered reveal closes after three days, showing nothing', (await a.me()).intro.phase === 'unrevealed' && !(await a.intro(id, 'reveal', 'yes')).ok);
await saveIntro(scheduled);
await a.post('/api/report', JSON.stringify({ text: 'They were rude on the call.' }));
const reports = founder('reports');
check('a report reaches the founder, with who and which introduction', /They were rude/.test(reports) && reports.includes(id) && /flow-b/.test(reports) && /open report/.test(founder('people')));
check('an empty report is refused', !(await a.post('/api/report', JSON.stringify({ text: ' ' }))).ok);
check('the other person is told nothing about it', !JSON.stringify(await b.me()).includes('rude'));
await a.intro(id, 'reveal', 'yes');
check('one yes reveals nothing', (await a.me()).intro.phase === 'reveal_wait'
  && (await fetch(`${base}/api/photo?intro=${id}`, { headers: a.h })).status === 404);
await b.intro(id, 'reveal', 'yes');
ma = await a.me();
const photo = await fetch(`${base}/api/photo?intro=${id}`, { headers: a.h });
check('two yeses reveal the photo and first name', ma.intro.phase === 'revealed' && !!ma.intro.name && photo.status === 200
  && Buffer.from(await photo.arrayBuffer()).equals(jpeg), JSON.stringify(ma.intro));
const revealed = await getIntro(id);
founder('end', id);
check('the founder can end an introduction, and the photo goes with it', (await a.me()).intro.phase === 'closed'
  && (await fetch(`${base}/api/photo?intro=${id}`, { headers: a.h })).status === 404);
await saveIntro(revealed);
const counted = founder('stats');
check('the founder can see the five numbers', /both said yes\s+100%  \(1 of 1\)/.test(counted) && /calls that happened\s+100%/.test(counted), counted);
await call(a);
check('talking to the matchmaker afterwards counts as the debrief', (await a.me()).debriefDue === false);
const left = (await stored('flow-a')).credits;
check('one credit is left for the next introduction', left === 1, String(left));
await a.intro(id, 'done');
check('closing the introduction returns to the profile', !(await a.me()).intro);
await fetch(base + '/api/me', { method: 'DELETE', headers: b.h });
check('deleting your data signs you out', (await b.me()).invited === false);
const rest = await getIntro(id);
check('and removes what was written about you', !Object.keys(rest.pitch).length && !rest.rationale && !Object.keys(rest.feedback).length && !(await stored('flow-b')));
check('without handing out a credit for a call that happened', (await stored('flow-a')).credits === left);
await fetch(base + '/api/me', { method: 'DELETE', headers: a.h });
check('the reports you wrote go too', (await listReports()).length === 0);
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
