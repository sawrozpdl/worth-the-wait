// Checks who is emailed, when, and that an email never says anything about anybody. Uses a pretend mail
// server on this machine, so nothing leaves it.   DATA_DIR=/some/empty/dir npm run mail
import net from 'node:net';
import crypto from 'node:crypto';

if (!process.env.DATA_DIR && !process.env.DATABASE_URL) { console.error('Set DATA_DIR or DATABASE_URL to somewhere empty.'); process.exit(1); }
const got = [];
let refuse = false;
const server = net.createServer((sock) => {
  let data = null, rest = '', to = '';
  sock.on('error', () => {});
  sock.write('220 pretend\r\n');
  sock.on('data', (d) => {
    rest += d;
    for (let i; (i = rest.indexOf('\r\n')) >= 0;) {
      const line = rest.slice(0, i); rest = rest.slice(i + 2);
      if (data) { if (line === '.') { got.push({ to, text: data.join('\n') }); data = null; sock.write('250 ok\r\n'); } else data.push(line); }
      else if (/^RCPT/i.test(line)) { to = line.match(/<(.*)>/)[1]; sock.write(refuse ? `550 no such person ${to}\r\n` : '250 ok\r\n'); }
      else if (/^DATA/i.test(line)) { data = []; sock.write('354 go\r\n'); }
      else sock.write(/^QUIT/i.test(line) ? '221 bye\r\n' : '250 ok\r\n');
    }
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
Object.assign(process.env, { FAKE_VOICE: '1', SMTP_URL: `smtp://127.0.0.1:${server.address().port}`, MAIL_FROM: 'hello@example.com', BASE_URL: 'https://app.example.com' });
const S = await import('../server/store.mjs');
const I = await import('../server/intros.mjs');
const { sendDue, mailOff, mailFailed, addressAdded, validEmail } = await import('../server/mail.mjs');

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : '  ' + detail}`); if (!ok) failed++; };
if ((await S.listUsers()).length) { console.error(`There are already people in ${S.storageIs()}. Refusing to run.`); process.exit(1); }
const person = async (email, name) => { const u = { ...(await S.getUser(crypto.randomUUID())), email, credits: 1, profile: { basics: { first_name: { value: name } } } }; await S.saveUser(u); return u.uid; };
const a = await person('a@example.org', 'Zelda'), b = await person('b@example.org', 'Quentin');
const { id } = I.newIntro(a, b, {});
const set = async (more) => I.saveIntro({ ...(await I.getIntro(id)), ...more });
await I.saveIntro({ ...I.newIntro(a, b, { rationale: 'secretreason', pitch: { [a]: 'secretpitch', [b]: 'secretpitch' } }), id });
const all = [];
/** Run a round and say who got mail, e.g. "a b". */
const round = async (now) => { got.length = 0; await sendDue(now); all.push(...got); return got.map((m) => m.to[0]).sort().join(' '); };
const HOUR = 3600e3, iso = (ms) => new Date(Date.now() + ms).toISOString();

check('a proposal the founder has not sent emails nobody', (await round()) === '');
await set({ status: 'pitched', pitchedAt: iso(0) });
await Promise.all([sendDue(), sendDue(), sendDue()]);
check('a pitch emails both, once, even from three rounds at the same time', got.map((m) => m.to[0]).sort().join(' ') === 'a b', JSON.stringify(got.map((m) => m.to)));
all.push(...got);
check('and not again', (await round()) === '');
await I.answer(id, a, 'yes');
check('one yes says nothing to anyone, least of all the other person', (await round()) === '');
await I.answer(id, b, 'yes');
check('two yeses email both', (await round()) === 'a b');
await set({ call: { at: iso(HOUR), url: 'https://meet.example.com/secretlink' } });
check('a call time emails both', (await round()) === 'a b');
await set({ call: { at: iso(2 * HOUR), url: 'https://meet.example.com/secretlink' } });
check('and a new time does too', (await round()) === 'a b');
check('once the call is over both are asked to come back, without anyone doing anything', (await round(Date.now() + 3 * HOUR)) === 'a b');
await set({ call: { at: iso(-HOUR), url: 'https://meet.example.com/secretlink' } });
await I.reveal(id, a, 'yes');
check('one reveal says nothing to anyone', (await round()) === '');
await I.reveal(id, b, 'yes');
check('two reveals email both', (await round()) === 'a b');
check('no email says anything about anybody', all.length === 12 && all.every((m) => !/zelda|quentin|secret|meet\.example|match|dat(e|ing)\b/i.test(m.text.replace(/^Date:.*$/m, ''))), all[0]?.text);
check('every email has the way in and the way out', all.every((m) => m.text.includes('https://app.example.com') && /Reply to stop/.test(m.text)));

const c = await person('', 'Una'), d = await person('d@example.org', 'Vera');
const two = I.newIntro(c, d, { status: 'pitched', pitchedAt: iso(0) });
await I.saveIntro(two);
refuse = true;
check('a refused email is not counted as sent', (await round()) === '');
refuse = false;
check('it is not tried again at once', (await round()) === '');
check('but it is a few minutes later', (await round(Date.now() + 6 * 60e3)) === 'd');
await S.saveUser({ ...(await S.getUser(c)), email: 'c@example.org' }); await addressAdded(c);
check('someone whose address is added later still hears', (await round()) === 'c');
await I.cancel(two.id);
check('a cancelled pitch nobody answered emails nobody', (await round()) === '');

const e = await person('e@example.org', 'Wim');
const three = I.newIntro(e, d, { status: 'pitched', pitchedAt: iso(0) });
await I.saveIntro(three);
refuse = true;
for (let n = 0; n < 7; n++) await round(Date.now() + n * 30 * 60e3);
check('after five tries it stops, and the founder can see that', mailFailed(await I.getIntro(three.id), e));
refuse = false;
await S.exclusive(async () => { await I.withdraw(e); await S.deleteUser(e); });
check('someone who has left is never emailed', !(await round(Date.now() + 30 * HOUR)).includes('e'));

check('addresses are checked', validEmail('ana.b+x@mail.example.org') && !['', 'ana', 'a@b', 'a@b.c\nBcc: x@y.zz', 'a b@c.dd', 'a@x.com,b@y.com'].some(validEmail));
process.env.SMTP_URL = 'smtps://user:pass@mail.example.com';
check('in simulation nothing goes to a real mail server', /simulation/.test(mailOff()));

for (const u of await S.listUsers()) await S.deleteUser(u.uid);
for (const i of await I.listIntros()) await I.dropIntro(i.id);
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
