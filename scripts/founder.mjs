// The founder's tools for the hand-run test. Run `npm run founder` for the list of commands.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

for (const line of fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8').split('\n') : []) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
const { cfg } = await import('../server/config.mjs');
const { getUser, saveUser, listUsers, hasPhoto, readPhoto, removePhoto, photoChecked, exclusive, storageIs } = await import('../server/store.mjs');
const I = await import('../server/intros.mjs');
const { listReports, saveReport } = await import('../server/reports.mjs');
const { stats } = await import('../server/stats.mjs');
const { score } = await import('../server/extract.mjs');
const { writeUp } = await import('../server/writeup.mjs');
const { sendDue, mailOff, mailFailed, validEmail, addressAdded } = await import('../server/mail.mjs');
const { propose, pool, leaks } = await import('../server/matchmaker.mjs');

const [cmd, ...args] = process.argv.slice(2);
const die = (msg) => { console.error(msg); process.exit(1); };
const who = (u) => u.label || u.profile?.basics?.first_name?.value || u.uid.slice(0, 8);
const b = (u, k) => u.profile?.basics?.[k]?.value || '-';

async function findUser(key) {
  if (!key) die('Say who: a label or the start of an id.');
  const hits = (await listUsers()).filter((u) => u.uid.startsWith(key) || u.label.toLowerCase() === key.toLowerCase());
  if (hits.length !== 1) die(hits.length ? `"${key}" matches ${hits.length} people. Be more specific.` : `Nobody matches "${key}".`);
  return hits[0];
}
async function findIntro(key) {
  const hits = (await I.listIntros()).filter((i) => key && i.id.startsWith(key));
  if (hits.length !== 1) die(hits.length ? `"${key}" matches ${hits.length} introductions.` : `No introduction matches "${key}".`);
  return hits[0];
}
const photoUnseen = (u) => hasPhoto(u) && !photoChecked(u);
const problems = (i, a, bb) => (i.status !== 'proposed' ? [] : [[a, bb], [bb, a]].flatMap(([reader, about]) => {
  return [
    ...leaks(i.pitch[reader.uid] || '', about).map((what) => `what ${who(reader)} would read gives away ${what}`),
    ...(photoUnseen(about) ? [`you haven't looked at ${who(about)}'s photo yet (founder photo ${about.uid.slice(0, 8)})`] : []),
  ];
}));
async function describe(i) {
  const a = await getUser(i.a), bb = await getUser(i.b);
  const at = (uid) => (i.status === 'proposed' ? '' : ` (${I.phaseFor(i, uid)})`);
  console.log(`\n${i.id}  ${i.status}  score ${i.score}  ${who(a)}${at(i.a)}  +  ${who(bb)}${at(i.b)}`);
  for (const w of problems(i, a, bb)) console.log(`  NOT READY TO SEND: ${w}`);
  for (const u of [a, bb]) if (mailFailed(i, u.uid)) console.log(`  EMAIL NOT DELIVERED: tell ${who(u)} yourself, or fix the address with \`founder email\``);
  if (i.call) console.log(`  call: ${i.call.at}  ${i.call.url}`);
  return [a, bb];
}

/** Who the founder still has to message by hand. */
const toTell = (people) => {
  const left = people.filter((u) => mailOff() || !u.email).map(who);
  return left.length ? `Tell ${left.join(' and ')} to open the app. ` : '';
};
const newToken = () => crypto.randomBytes(18).toString('base64url');

const commands = {
  async invite() {
    const email = args.length > 1 && args.at(-1).includes('@') && !args.at(-1).startsWith('@') ? args.pop() : '';
    const label = args.join(' ').trim();
    if (!label) die('Usage: founder invite <a private note for who this is, e.g. their handle> [their email]');
    if (email && !validEmail(email)) die(`"${email}" doesn't look like an email address.`);
    const user = await getUser(crypto.randomUUID());
    user.label = label;
    user.email = email;
    user.invite = newToken();
    await saveUser(user);
    console.log(`Invited "${label}". Send them this link (it signs in whoever opens it, so send it privately):\n${cfg().baseUrl}/i/${user.invite}`);
  },
  async link() {
    const u = await findUser(args[0]);
    u.invite = newToken();
    await saveUser(u);
    console.log(`A new link for ${who(u)}. The old one no longer works; browsers already signed in stay signed in.\n${cfg().baseUrl}/i/${u.invite}`);
  },
  async email() {
    const u = await findUser(args[0]);
    const to = args[1] === 'none' ? '' : args[1];
    if (to === undefined || (to && !validEmail(to))) die('Usage: founder email <who> <address, or none>');
    u.email = to;
    await saveUser(u);
    if (to) await addressAdded(u.uid);
    console.log(to ? `${who(u)} will be emailed when there is news.` : `${who(u)} will not be emailed. Tell them yourself when there is news.`);
  },
  async people() {
    const rows = (await listUsers()).map((u) => ({
      who: who(u), id: u.uid.slice(0, 8), age: b(u, 'age'), where: b(u, 'location'), is: b(u, 'gender'), seeks: b(u, 'seeking'),
      strength: u.strength, calls: u.sessions.length, minutes: Math.round(u.voiceSeconds / 60), photo: hasPhoto(u),
      ready: u.ready && hasPhoto(u), credits: u.credits, email: !!u.email,
      note: [u.profile?.flags?.possible_minor && 'MAYBE UNDER 18', u.profile?.flags?.friend_mode && 'wants friends',
        photoUnseen(u) && 'photo not looked at', u.sessions.some((s) => s.status === 'failed') && 'write-up failed', u.sessions.at(-1)?.status === 'refused' && 'refused transcription',
      ].filter(Boolean).join(', '),
    }));
    console.table(rows);
    console.log(`${rows.length} people, ${(await pool()).length} available to introduce right now.`);
  },
  async photo() {
    const u = await findUser(args[0]);
    const jpeg = hasPhoto(u) && await readPhoto(u.uid);
    if (!jpeg) die(`${who(u)} has not added a photo.`);
    const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wtw-photo-')), 'photo.jpg'); // only this account can open it
    fs.writeFileSync(copy, jpeg);
    u.photoSeenAt = new Date().toISOString();
    await saveUser(u);
    console.log(`${copy}\nThis is a copy: delete it when you have looked. If it isn't a decent photo of one adult, run \`founder reject-photo ${u.uid.slice(0, 8)}\`.`);
    if (process.platform === 'darwin' && process.stdout.isTTY) spawn('open', [copy], { stdio: 'ignore', detached: true }).unref();
  },
  async 'reject-photo'() {
    const u = await findUser(args[0]);
    if (!hasPhoto(u)) die(`${who(u)} has not added a photo.`);
    await removePhoto(u.uid);
    console.log(`Removed. ${who(u)} will be asked for a photo again. Tell them why.`);
  },
  async reports() {
    const open = (await listReports()).filter((r) => !r.closedAt);
    if (!open.length) return console.log('No open reports.');
    const all = await listUsers();
    const name = (uid) => { const u = all.find((x) => x.uid === uid); return u ? who(u) : 'someone who has left'; };
    for (const r of open) console.log(`\n${r.id}  ${r.at}  from ${name(r.uid)}${r.about ? `, during the introduction ${r.intro} with ${name(r.about)}` : ''}\n  ${r.text.replace(/\s+/g, ' ')}`);
    console.log('\n`founder end <introduction>` stops an introduction at once. `founder handled <report>` closes a report.');
  },
  async handled() {
    const hits = (await listReports()).filter((r) => args[0] && r.id.startsWith(args[0]));
    if (hits.length !== 1) die('Say which report, by its id from `founder reports`.');
    await saveReport({ ...hits[0], closedAt: new Date().toISOString() });
    console.log('Closed.');
  },
  async end() {
    const i = await findIntro(args[0]);
    if (i.status !== 'pitched') die('Only an introduction in progress can be ended.');
    await I.end(i.id);
    console.log('Ended for both people. Neither can see the other any more, and no credit was returned.');
  },
  async stats() {
    const real = (await listUsers()).map((u) => ({ ...u, sessions: cfg().fake ? u.sessions : u.sessions.filter((s) => !s.simulated) }));
    console.log(cfg().fake ? 'Simulation is on: these numbers include simulated calls.\n' : '');
    for (const r of stats(real, await I.listIntros())) {
      const verdict = r.whole ? (r.below ? 'BELOW THE LINE' : 'ok') : 'nothing to count yet';
      console.log(`${r.what.padEnd(30)} ${r.whole ? `${r.share}%  (${r.part} of ${r.whole})` : '-'}`.padEnd(54) + `at least ${r.least}%  ${verdict}`);
    }
    console.log('\nA first call counts as finished at five minutes. People who deleted their data are not counted in the first two lines.\nWith fewer than about 20 in a row, one person can swing it: read it as a hint, not a verdict.');
  },
  async retry() {
    const failed = (args[0] ? [await findUser(args[0])] : await listUsers()).filter((u) => u.sessions.some((s) => s.status === 'failed'));
    if (!failed.length) return console.log('No failed write-ups.');
    for (const u of failed) {
      const r = await writeUp(u.uid);
      console.log(`${who(u)}: ${r === 'done' ? `written up, strength ${(await getUser(u.uid)).strength}` : r}`);
    }
  },
  async adult() {
    const u = await findUser(args[0]);
    if (!u.profile?.flags?.possible_minor) die(`${who(u)} is not flagged as a possible minor.`);
    u.profile.flags.possible_minor = false;
    Object.assign(u, score(u.profile));
    await saveUser(u);
    console.log(`${who(u)} can call again. Only do this if you know they are 18 or older.`);
  },
  async propose() {
    const r = await propose();
    console.log(`${r.people} people available, ${r.considered} pairs judged${r.skipped ? `, ${r.skipped} left for next time` : ''}${cfg().fake ? ' (simulated)' : ''}.`);
    if (!r.saved.length) console.log('No pair was strong enough to propose.');
    for (const i of r.saved) {
      const [a, bb] = await describe(i);
      console.log(`  (A is ${who(a)}, B is ${who(bb)})\n  why:   ${i.rationale}\n  risks: ${i.risks}`);
    }
    if (r.passedOver.length) console.log('\nPassed over:');
    for (const p of r.passedOver.slice(0, 10)) console.log(`  ${who(p.a)} + ${who(p.b)}, score ${p.score}: ${p.rationale}`);
    if (r.saved.length) console.log('\nRead one with `founder show <id>`, then `founder approve <id>` to send both pitches.');
  },
  async intros() {
    const all = await I.listIntros();
    if (!all.length) console.log('No introductions yet. Run `founder propose`.');
    for (const i of all) await describe(i);
  },
  async show() {
    const i = await findIntro(args[0]);
    const [a, bb] = await describe(i);
    console.log(`  (A is ${who(a)}, B is ${who(bb)})\n  why:   ${i.rationale}\n  risks: ${i.risks}`);
    console.log(`\nWhat ${who(a)} will read:\n  ${i.pitch[i.a]}\n\nWhat ${who(bb)} will read:\n  ${i.pitch[i.b]}`);
    for (const u of [a, bb]) if (i.feedback[u.uid]) console.log(`\nAfter the call, ${who(u)} said:\n  ${i.feedback[u.uid]}`);
  },
  async approve() {
    const i = await findIntro(args[0]);
    const a = await getUser(i.a), bb = await getUser(i.b);
    if (i.status !== 'proposed') die('That introduction has already been sent or cancelled.');
    for (const u of [a, bb]) if (await I.isBusy(u.uid)) die(`${who(u)} already has an introduction in progress.`);
    const wrong = problems(i, a, bb);
    if (wrong.length) die(`Not sent: ${wrong.join('; ')}`);
    i.status = 'pitched';
    i.pitchedAt = new Date().toISOString();
    await I.saveIntro(i);
    for (const x of await I.listIntros()) { // other proposals for these two people no longer apply
      if (x.status === 'proposed' && [x.a, x.b].some((u) => u === i.a || u === i.b)) await I.dropIntro(x.id);
    }
    console.log(`Sent. ${toTell([a, bb])}They have 48 hours to answer.`);
  },
  async drop() {
    const i = await findIntro(args[0]);
    if (i.status !== 'proposed') die('Only a proposal that has not been sent can be dropped. Use `cancel` instead.');
    await I.dropIntro(i.id);
    console.log('Dropped.');
  },
  async credit() {
    const u = await findUser(args[0]);
    u.credits += 2;
    await saveUser(u);
    await I.settleAllFor(u.uid);
    console.log(`${who(u)} paid: 2 introductions added, ${(await getUser(u.uid)).credits} left after the current one.`);
  },
  async schedule() {
    const i = await findIntro(args[0]);
    const [, url, at] = args;
    if (!/^https:\/\/\S+$/.test(url || '') || !at || Number.isNaN(Date.parse(at))) {
      die('Usage: founder schedule <id> <https audio-call link> <time, e.g. 2027-01-09T19:00:00+05:45>');
    }
    if (!(i.status === 'pitched' && i.paid[i.a] && i.paid[i.b])) die('Both people need to have said yes and paid first.');
    i.call = { url, at: new Date(at).toISOString() };
    await I.saveIntro(i);
    console.log(`Scheduled for ${i.call.at}. Both people now see the time and the link in the app. ${toTell([await getUser(i.a), await getUser(i.b)])}`);
  },
  async cancel() {
    const i = await findIntro(args[0]);
    await I.cancel(i.id);
    console.log('Cancelled. Anyone who had paid for it has their credit back.');
  },
};

if (!commands[cmd]) {
  console.log(`Founder tools${cfg().fake ? ' (simulation is on: proposals are canned)' : ''}. Working on ${storageIs()}.

  invite <note> [email]          create a person and print their private invite link
  link <who>                     replace someone's invite link, for example if it was passed on
  email <who> <address|none>     where to tell them there is news
  people                         everyone, with profile strength and readiness
  photo <who>                    look at someone's photo (needed before their introduction is sent)
  reject-photo <who>             remove a photo that won't do; they are asked for another
  retry [who]                    write up calls whose write-up failed
  adult <who>                    clear the "maybe under 18" flag once you know they are an adult
  propose                        ask the model for the best pairs among people who are ready
  intros                         every introduction and where each person stands
  show <id>                      the reasoning, both pitches, and what each said afterwards
  approve <id>                   send both pitches (starts the 48-hour clock)
  drop <id>                      discard a proposal that has not been sent
  credit <who>                   record a $3 payment (two introductions)
  schedule <id> <link> <time>    set the audio call for a pair who have both paid
  cancel <id>                    stop an introduction and return credits (also when a call didn't happen)
  end <id>                       stop an introduction at once, no credits returned
  reports                        problems people have reported
  handled <report>               close a report
  stats                          the five numbers that decide whether the test goes on`);
  process.exit(cmd ? 1 : 0);
}
// Members may be using the app right now. These two ask the model something, so they lock only when they save.
await (['retry', 'propose'].includes(cmd) ? commands[cmd]() : exclusive(commands[cmd]));
if (['approve', 'schedule', 'cancel', 'email'].includes(cmd) && !mailOff()) {
  const { sent, failed } = await sendDue();
  if (sent || failed) console.log(`${sent} email${sent === 1 ? '' : 's'} sent${failed ? `, ${failed} failed and will be tried again` : ''}.`);
}
const waiting = (await listReports()).filter((r) => !r.closedAt).length;
if (waiting && !['reports', 'handled'].includes(cmd)) console.log(`\n${waiting} open report${waiting > 1 ? 's' : ''}. Read ${waiting > 1 ? 'them' : 'it'} with \`founder reports\`.`);
