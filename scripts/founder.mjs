// The founder's tools for the hand-run test. Run `npm run founder` for the list of commands.
import fs from 'node:fs';
import crypto from 'node:crypto';

for (const line of fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8').split('\n') : []) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
const { cfg } = await import('../server/config.mjs');
const { getUser, saveUser, listUsers, hasPhoto } = await import('../server/store.mjs');
const I = await import('../server/intros.mjs');
const { score } = await import('../server/extract.mjs');
const { writeUp } = await import('../server/writeup.mjs');
const { propose, pool, leaks } = await import('../server/matchmaker.mjs');

const [cmd, ...args] = process.argv.slice(2);
const die = (msg) => { console.error(msg); process.exit(1); };
const who = (u) => u.label || u.profile?.basics?.first_name?.value || u.uid.slice(0, 8);
const b = (u, k) => u.profile?.basics?.[k]?.value || '-';

function findUser(key) {
  if (!key) die('Say who: a label or the start of an id.');
  const hits = listUsers().filter((u) => u.uid.startsWith(key) || u.label.toLowerCase() === key.toLowerCase());
  if (hits.length !== 1) die(hits.length ? `"${key}" matches ${hits.length} people. Be more specific.` : `Nobody matches "${key}".`);
  return hits[0];
}
function findIntro(key) {
  const hits = I.listIntros().filter((i) => key && i.id.startsWith(key));
  if (hits.length !== 1) die(hits.length ? `"${key}" matches ${hits.length} introductions.` : `No introduction matches "${key}".`);
  return hits[0];
}
const problems = (i) => (i.status !== 'proposed' ? [] : [i.a, i.b].flatMap((uid) => {
  const about = getUser(I.otherOf(i, uid));
  return leaks(i.pitch[uid] || '', about).map((what) => `what ${who(getUser(uid))} would read gives away ${what}`);
}));
function describe(i) {
  const a = getUser(i.a), bb = getUser(i.b);
  const at = (uid) => (i.status === 'proposed' ? '' : ` (${I.phaseFor(i, uid)})`);
  console.log(`\n${i.id}  ${i.status}  score ${i.score}  ${who(a)}${at(i.a)}  +  ${who(bb)}${at(i.b)}`);
  for (const w of problems(i)) console.log(`  CANNOT BE SENT: ${w}`);
  if (i.call) console.log(`  call: ${i.call.at}  ${i.call.url}`);
  return [a, bb];
}

const commands = {
  invite() {
    const label = args.join(' ').trim();
    if (!label) die('Usage: founder invite <a private note for who this is, e.g. their handle>');
    const user = getUser(crypto.randomUUID());
    user.label = label;
    user.invite = crypto.randomBytes(18).toString('base64url');
    saveUser(user);
    console.log(`Invited "${label}". Send them this link (it signs in whoever opens it, so send it privately):\n${cfg().baseUrl}/i/${user.invite}`);
  },
  people() {
    const rows = listUsers().map((u) => ({
      who: who(u), id: u.uid.slice(0, 8), age: b(u, 'age'), where: b(u, 'location'), is: b(u, 'gender'), seeks: b(u, 'seeking'),
      strength: u.strength, calls: u.sessions.length, minutes: Math.round(u.voiceSeconds / 60), photo: hasPhoto(u.uid),
      ready: u.ready && hasPhoto(u.uid), credits: u.credits,
      note: [u.profile?.flags?.possible_minor && 'MAYBE UNDER 18', u.profile?.flags?.friend_mode && 'wants friends',
        u.sessions.some((s) => s.status === 'failed') && 'write-up failed', u.sessions.at(-1)?.status === 'refused' && 'refused transcription',
      ].filter(Boolean).join(', '),
    }));
    console.table(rows);
    console.log(`${rows.length} people, ${pool().length} available to introduce right now.`);
  },
  async retry() {
    const failed = (args[0] ? [findUser(args[0])] : listUsers()).filter((u) => u.sessions.some((s) => s.status === 'failed'));
    if (!failed.length) return console.log('No failed write-ups.');
    for (const u of failed) {
      const r = await writeUp(u.uid);
      console.log(`${who(u)}: ${r === 'done' ? `written up, strength ${getUser(u.uid).strength}` : r}`);
    }
  },
  adult() {
    const u = findUser(args[0]);
    if (!u.profile?.flags?.possible_minor) die(`${who(u)} is not flagged as a possible minor.`);
    u.profile.flags.possible_minor = false;
    Object.assign(u, score(u.profile));
    saveUser(u);
    console.log(`${who(u)} can call again. Only do this if you know they are 18 or older.`);
  },
  async propose() {
    const r = await propose();
    console.log(`${r.people} people available, ${r.considered} pairs judged${r.skipped ? `, ${r.skipped} left for next time` : ''}${cfg().fake ? ' (simulated)' : ''}.`);
    if (!r.saved.length) console.log('No pair was strong enough to propose.');
    for (const i of r.saved) {
      describe(i);
      console.log(`  (A is ${who(getUser(i.a))}, B is ${who(getUser(i.b))})\n  why:   ${i.rationale}\n  risks: ${i.risks}`);
    }
    if (r.passedOver.length) console.log('\nPassed over:');
    for (const p of r.passedOver.slice(0, 10)) console.log(`  ${who(p.a)} + ${who(p.b)}, score ${p.score}: ${p.rationale}`);
    if (r.saved.length) console.log('\nRead one with `founder show <id>`, then `founder approve <id>` to send both pitches.');
  },
  intros() {
    const all = I.listIntros();
    if (!all.length) console.log('No introductions yet. Run `founder propose`.');
    for (const i of all) describe(i);
  },
  show() {
    const i = findIntro(args[0]);
    const [a, bb] = describe(i);
    console.log(`  (A is ${who(a)}, B is ${who(bb)})\n  why:   ${i.rationale}\n  risks: ${i.risks}`);
    console.log(`\nWhat ${who(a)} will read:\n  ${i.pitch[i.a]}\n\nWhat ${who(bb)} will read:\n  ${i.pitch[i.b]}`);
    for (const u of [a, bb]) if (i.feedback[u.uid]) console.log(`\nAfter the call, ${who(u)} said:\n  ${i.feedback[u.uid]}`);
  },
  approve() {
    const i = findIntro(args[0]);
    if (i.status !== 'proposed') die('That introduction has already been sent or cancelled.');
    for (const uid of [i.a, i.b]) if (I.isBusy(uid)) die(`${who(getUser(uid))} already has an introduction in progress.`);
    const wrong = problems(i);
    if (wrong.length) die(`Not sent: ${wrong.join('; ')}. Drop it and run \`founder propose\` again.`);
    i.status = 'pitched';
    i.pitchedAt = new Date().toISOString();
    I.saveIntro(i);
    for (const x of I.listIntros()) { // other proposals for these two people no longer apply
      if (x.status === 'proposed' && [x.a, x.b].some((u) => u === i.a || u === i.b)) I.dropIntro(x.id);
    }
    console.log(`Sent. Tell ${who(getUser(i.a))} and ${who(getUser(i.b))} to open the app: they have 48 hours to answer.`);
  },
  drop() {
    const i = findIntro(args[0]);
    if (i.status !== 'proposed') die('Only a proposal that has not been sent can be dropped. Use `cancel` instead.');
    I.dropIntro(i.id);
    console.log('Dropped.');
  },
  credit() {
    const u = findUser(args[0]);
    u.credits += 2;
    saveUser(u);
    I.settleAllFor(u.uid);
    console.log(`${who(u)} paid: 2 introductions added, ${getUser(u.uid).credits} left after the current one.`);
  },
  schedule() {
    const i = findIntro(args[0]);
    const [, url, at] = args;
    if (!/^https:\/\/\S+$/.test(url || '') || !at || Number.isNaN(Date.parse(at))) {
      die('Usage: founder schedule <id> <https audio-call link> <time, e.g. 2027-01-09T19:00:00+05:45>');
    }
    if (!(i.status === 'pitched' && i.paid[i.a] && i.paid[i.b])) die('Both people need to have said yes and paid first.');
    i.call = { url, at: new Date(at).toISOString() };
    I.saveIntro(i);
    console.log(`Scheduled for ${i.call.at}. Both people now see the time and the link in the app.`);
  },
  cancel() {
    const i = findIntro(args[0]);
    I.cancel(i);
    console.log('Cancelled. Anyone who had paid for it has their credit back.');
  },
};

if (!commands[cmd]) {
  console.log(`Founder tools${cfg().fake ? ' (simulation is on: proposals are canned)' : ''}

  invite <note>                  create a person and print their private invite link
  people                         everyone, with profile strength and readiness
  retry [who]                    write up calls whose write-up failed
  adult <who>                    clear the "maybe under 18" flag once you know they are an adult
  propose                        ask the model for the best pairs among people who are ready
  intros                         every introduction and where each person stands
  show <id>                      the reasoning, both pitches, and what each said afterwards
  approve <id>                   send both pitches (starts the 48-hour clock)
  drop <id>                      discard a proposal that has not been sent
  credit <who>                   record a $3 payment (two introductions)
  schedule <id> <link> <time>    set the audio call for a pair who have both paid
  cancel <id>                    stop an introduction and return credits`);
  process.exit(cmd ? 1 : 0);
}
await commands[cmd]();
