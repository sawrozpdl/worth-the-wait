// Emails that say "open the app", and nothing else. Never the pitch, never a word about the other person,
// not even in the subject: an email can be read on a locked phone by whoever is holding it.
// Nothing sends one at the moment something happens. Instead this looks at where each person stands and
// what they have already been told, so news that comes with time is sent too and a restart loses nothing.
import nodemailer from 'nodemailer';
import { cfg } from './config.mjs';
import { exclusive, getUser, userExists } from './store.mjs';
import { listIntros, getIntro, saveIntro, phaseFor } from './intros.mjs';

const MAX_TRIES = 5;
const AGAIN_MS = 5 * 60 * 1000; // times the number of tries so far; also how long a send may take before it counts as lost
const SUBJECT = 'You have news from Worth the Wait';
const LINES = {
  pitch: 'There’s something new for you in the app. It’s there for 48 hours.',
  yes: 'There’s a next step for you in the app.',
  call: 'A time has been set. You’ll find it in the app.',
  after: 'There’s a question waiting for you in the app. It’s there for three days.',
  revealed: 'There’s an answer for you in the app.',
  cancelled: 'Something has changed. The app has the details.',
};
const NEWS = { pitch: 'pitch', pay: 'yes', waiting_pay: 'yes', scheduling: 'yes', call: 'call', reveal_ask: 'after', revealed: 'revealed', cancelled: 'cancelled' };

export const validEmail = (s) => typeof s === 'string' && s.length <= 254 && /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\.]{2,}$/.test(s);
const local = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);

/** Why no email is sent, or null if it is. */
export function mailOff() {
  const c = cfg();
  if (!c.smtpUrl) return 'SMTP_URL is not set';
  if (!c.mailFrom) return 'MAIL_FROM is not set';
  if (c.fake && !local(c.smtpUrl)) return 'simulation is on, so real people are not emailed';
  return null;
}

/** What this person should have been told by now: [a key that is told once, the line to send]. */
function news(intro, uid, now) {
  const kind = NEWS[phaseFor(intro, uid, now)];
  return kind && [kind === 'call' ? `call ${intro.call.at}` : kind, LINES[kind]]; // a new time is new news
}
const due = (told, now) => !told || (!told.sentAt && !told.noAddress && told.tries < MAX_TRIES && now - new Date(told.at).getTime() > AGAIN_MS * told.tries);
/** For the founder: did this person's latest news fail to go out for good? */
export function mailFailed(intro, uid, now = Date.now()) {
  const n = news(intro, uid, now), told = n && intro.told?.[uid]?.[n[0]];
  return !!told && !told.sentAt && !told.noAddress && told.tries >= MAX_TRIES;
}

const mark = (id, uid, key, change) => exclusive(async () => {
  const intro = await getIntro(id);
  if (!intro) return;
  const mine = intro.told?.[uid] || {};
  intro.told = { ...intro.told, [uid]: { ...mine, [key]: { ...mine[key], ...change } } };
  await saveIntro(intro);
});

/** Take one email so that nobody else sends it. Returns the address, or null if there is nothing to send after all. */
const claim = (id, uid, key, now) => exclusive(async () => {
  const intro = await getIntro(id);
  if (!intro || news(intro, uid, now)?.[0] !== key || !due(intro.told?.[uid]?.[key], now) || !(await userExists(uid))) return null;
  const { email } = await getUser(uid);
  await mark(id, uid, key, email ? { at: new Date(now).toISOString(), tries: (intro.told?.[uid]?.[key]?.tries || 0) + 1 } : { noAddress: true });
  return email || null;
});

/** Send everything that is due. Safe to run from several places at once. */
export async function sendDue(now = Date.now()) {
  const count = { sent: 0, failed: 0 };
  if (mailOff()) return count;
  const c = cfg();
  let post = null;
  for (const intro of await listIntros()) {
    for (const uid of [intro.a, intro.b]) {
      const n = news(intro, uid, now);
      if (!n || !due(intro.told?.[uid]?.[n[0]], now)) continue;
      const to = await claim(intro.id, uid, n[0], now);
      if (!to) continue;
      try {
        post ||= nodemailer.createTransport({
          url: c.smtpUrl, requireTLS: !local(c.smtpUrl), connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
        });
        await post.sendMail({
          from: c.mailFrom, to, replyTo: c.contactEmail || c.mailFrom, subject: SUBJECT,
          text: `${n[1]}\n\n${c.baseUrl}\n\nIf it doesn’t know who you are, open your invite link again.\n\nYou’re getting this because you gave us this address. Reply to stop these emails.\n`,
        });
        await mark(intro.id, uid, n[0], { sentAt: new Date().toISOString() });
        count.sent++;
      } catch (err) { // the claim stands, so it is tried again later; the address stays out of the log
        console.error(`[mail] introduction ${intro.id}: ${String(err.message).replaceAll(to, 'the address')}`);
        count.failed++;
      }
    }
  }
  return count;
}

/** Someone's address changed: whatever they could not be told for want of one is due again. */
export const addressAdded = (uid) => exclusive(async () => {
  for (const intro of await listIntros()) {
    const mine = intro.told?.[uid];
    if (!mine) continue;
    intro.told[uid] = Object.fromEntries(Object.entries(mine).filter(([, t]) => t.sentAt));
    await saveIntro(intro);
  }
});

/** The server's own round. The founder's commands send straight away; this catches everything else. */
export function keepSending() {
  const round = async () => {
    await sendDue().catch((err) => console.error(`[mail] ${err.message}`));
    setTimeout(round, cfg().mailEverySeconds * 1000).unref();
  };
  round();
}
