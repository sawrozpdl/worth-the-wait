// Checks the storage underneath the app: overlapping changes, half-finished changes, awkward text.
//   DATA_DIR=/some/empty/dir npm run storage
//   DATABASE_URL=postgres://.../an_empty_database npm run storage
import { fork } from 'node:child_process';
import crypto from 'node:crypto';

if (!process.env.DATA_DIR && !process.env.DATABASE_URL) { console.error('Set DATA_DIR or DATABASE_URL to somewhere empty.'); process.exit(1); }
const S = await import('../server/store.mjs');
const I = await import('../server/intros.mjs');
const { report, listReports, dropReportsBy } = await import('../server/reports.mjs');
const shared = !!process.env.DATABASE_URL; // files are only safe within one process

const add = (uid) => S.exclusive(async () => {
  const u = await S.getUser(uid);
  await new Promise((r) => setTimeout(r, 1)); // leave room for somebody else to get in between
  await S.saveUser({ ...u, credits: u.credits + 1 });
});
if (process.argv[2] === 'add') { await Promise.all(Array.from({ length: 20 }, () => add(process.argv[3]))); process.exit(0); }

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : '  ' + detail}`); if (!ok) failed++; };
if ((await S.listUsers()).length) { console.error(`There are already people in ${S.storageIs()}. Refusing to run.`); process.exit(1); }
console.log(`Testing ${S.storageIs()}`);
const person = async (more) => { const u = { ...(await S.getUser(crypto.randomUUID())), ...more }; await S.saveUser(u); return u.uid; };

const uid = await person({ label: 'one', invite: 'a'.repeat(24) });
await Promise.all(Array.from({ length: 20 }, () => add(uid)));
check('twenty overlapping changes all count', (await S.getUser(uid)).credits === 20, String((await S.getUser(uid)).credits));
if (shared) {
  await Promise.all([1, 2, 3].map(() => new Promise((done) => fork('scripts/store-test.mjs', ['add', uid]).on('exit', done))));
  check('and so do changes from three other processes', (await S.getUser(uid)).credits === 80, String((await S.getUser(uid)).credits));
  await S.exclusive(async () => { await S.saveUser({ ...(await S.getUser(uid)), credits: 0 }); throw new Error('stop'); }).catch(() => {});
  check('a change that fails half-way leaves nothing behind', (await S.getUser(uid)).credits === 80);
}
check('after a failed change the next one still works', await S.exclusive(async () => { throw new Error('stop'); }).catch(() => S.exclusive(async () => true)));

check('an invite finds its person, and only its person', (await S.findByInvite('a'.repeat(24)))?.uid === uid && !(await S.findByInvite('b'.repeat(24))) && !(await S.findByInvite("' or 1=1")));
const odd = 'nul \0 half \ud83d quote \' " नमस्ते 🙂';
await S.saveUser({ ...(await S.getUser(uid)), label: odd });
check('awkward text can be saved', (await S.getUser(uid)).label.endsWith('quote \' " नमस्ते 🙂'));

const jpeg = crypto.randomBytes(300_000);
await S.savePhoto(uid, jpeg);
check('a photo comes back byte for byte, not yet looked at', Buffer.from(await S.readPhoto(uid)).equals(jpeg) && S.hasPhoto(await S.getUser(uid)) && !S.photoChecked(await S.getUser(uid)));
await S.removePhoto(uid);
check('and can be taken away', !(await S.readPhoto(uid)) && !S.hasPhoto(await S.getUser(uid)));

await S.bumpUsage(uid); await S.bumpUsage(uid); await S.bumpUsage(crypto.randomUUID());
const u = await S.usageToday(uid);
check('calls are counted per person and in total', u.mine === 2 && u.total === 3, JSON.stringify(u));

// Both say yes at the same moment: one of the answers must not wipe out the other, and one credit each is spent.
const [a, b] = [await person({ credits: 1 }), await person({ credits: 1 })];
const intro = I.newIntro(a, b, { status: 'pitched', pitchedAt: new Date().toISOString() });
await I.saveIntro(intro);
await Promise.all([I.answer(intro.id, a, 'yes'), I.answer(intro.id, b, 'yes'), I.answer(intro.id, a, 'yes')]);
const after = await I.getIntro(intro.id);
check('two answers at the same moment both count, and are paid for once', after.answers[a] === 'yes' && after.answers[b] === 'yes' && after.paid[a] && after.paid[b]
  && (await S.getUser(a)).credits === 0 && (await S.getUser(b)).credits === 0, JSON.stringify(after));

const sent = await Promise.all(Array.from({ length: 14 }, (_, n) => report(a, `problem ${n}`, after)));
check('nobody can have more than ten open reports', sent.filter(Boolean).length === 10 && (await listReports()).length === 10);
await S.exclusive(async () => { await I.withdraw(a); await dropReportsBy(a); await S.deleteUser(a); });
check('deleting someone returns the other person\'s credit', !(await S.userExists(a)) && (await S.getUser(b)).credits === 1 && (await I.getIntro(intro.id)).status === 'cancelled' && !(await listReports()).length);

for (const x of await S.listUsers()) await S.deleteUser(x.uid);
for (const i of await I.listIntros()) await I.dropIntro(i.id);
check('and nothing is left at the end', !(await S.listUsers()).length && !(await S.readPhoto(uid)));
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
