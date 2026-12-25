// Introductions: one pair, proposed by the model, approved by the founder, then walked through
// pitch -> both yes -> both paid -> blind call -> reveal.
import crypto from 'node:crypto';
import { cfg } from './config.mjs';
import { getUser, saveUser, userExists, exclusive, readDoc, listDocs, saveDoc, dropDoc } from './store.mjs';

const ID = /^[0-9a-f]{12}$/;
const DECIDE_MS = 48 * 3600 * 1000;   // time to answer a pitch
const CALL_MS = 15 * 60 * 1000;       // after this the call counts as over
const REVEAL_MS = 72 * 3600 * 1000;   // time after the call to answer the reveal question
const SETTLED_MS = 14 * 24 * 3600 * 1000; // after a reveal, how long before they may be introduced to someone else

export const validIntroId = (id) => typeof id === 'string' && ID.test(id);
export const getIntro = (id) => (validIntroId(id) ? readDoc('intros', id) : Promise.resolve(null));
export const saveIntro = (intro) => saveDoc('intros', intro);
export const dropIntro = (id) => dropDoc('intros', id);
export const listIntros = async () => (await listDocs('intros')).sort((x, y) => x.createdAt.localeCompare(y.createdAt));
export function newIntro(a, b, fields) {
  return {
    id: crypto.randomBytes(6).toString('hex'), a, b, createdAt: new Date().toISOString(),
    status: 'proposed', pitchedAt: null, score: 0, rationale: '', risks: '', pitch: {},
    answers: {}, paid: {}, call: null, reveal: {}, ack: {}, debrief: {}, feedback: {}, ...fields,
  };
}
export const otherOf = (intro, uid) => (intro.a === uid ? intro.b : intro.a);
const involves = (intro, uid) => intro.a === uid || intro.b === uid;

/** Where this person stands in this introduction. 'gone' means there is nothing to show them. */
export function phaseFor(intro, uid, now = Date.now()) {
  if (!involves(intro, uid) || intro.ack[uid] || intro.status === 'proposed') return 'gone';
  const other = otherOf(intro, uid);
  const mine = intro.answers[uid], theirs = intro.answers[other];
  if (mine === 'no') return 'gone';
  if (intro.status === 'cancelled') return mine ? 'cancelled' : 'gone';
  if (intro.status === 'ended') return mine ? 'closed' : 'gone';
  const expired = now > new Date(intro.pitchedAt).getTime() + DECIDE_MS;
  if (!mine) return expired ? 'gone' : 'pitch';
  if (theirs === 'no' || (!theirs && expired)) return 'passed';
  if (!theirs) return 'waiting';
  if (!intro.paid[uid]) return 'pay';
  if (!intro.paid[other]) return 'waiting_pay';
  if (!intro.call) return 'scheduling';
  if (now < new Date(intro.call.at).getTime() + CALL_MS) return 'call';
  const rm = intro.reveal[uid], rt = intro.reveal[other];
  if (rm === 'no') return 'unrevealed';
  const late = !(rm && rt) && now > new Date(intro.call.at).getTime() + CALL_MS + REVEAL_MS;
  if (late) return 'unrevealed';
  if (!rm) return 'reveal_ask';
  if (rt === 'no') return 'unrevealed';
  return rt ? 'revealed' : 'reveal_wait';
}

const FINISHED = ['gone', 'passed', 'unrevealed', 'revealed', 'cancelled', 'closed'];
/** The introduction to show: one that needs something from them before one that is only waiting to be closed. */
export async function currentIntro(uid) {
  const mine = (await listIntros()).filter((i) => phaseFor(i, uid) !== 'gone');
  return mine.find((i) => !FINISHED.includes(phaseFor(i, uid))) || mine.at(-1) || null;
}
/** Someone with an introduction in progress is not offered to anyone else. */
export const busyIn = (intros, uid, now = Date.now()) => intros.some((i) => {
  const phase = phaseFor(i, uid, now);
  if (phase === 'revealed') return now < new Date(i.call.at).getTime() + SETTLED_MS;
  return !FINISHED.includes(phase);
});
export const isBusy = async (uid) => busyIn(await listIntros(), uid);
/** Were these two ever actually introduced? A proposal the founder has not sent does not count. */
export const metBefore = (intros, a, b) => intros.some((i) => i.status !== 'proposed' && involves(i, a) && involves(i, b));

/** What the browser is allowed to know. The other person's name appears only after a mutual reveal. */
export async function viewFor(intro, uid) {
  const phase = phaseFor(intro, uid);
  const v = { id: intro.id, phase };
  if (phase === 'pitch') {
    v.pitch = intro.pitch[uid] || '';
    v.decideBy = new Date(new Date(intro.pitchedAt).getTime() + DECIDE_MS).toISOString();
  }
  if (phase === 'pay') v.payLink = cfg().paymentLink;
  if (phase === 'call' || phase === 'revealed') { v.callAt = intro.call.at; v.callUrl = intro.call.url; }
  if (phase === 'reveal_ask') v.decideBy = new Date(new Date(intro.call.at).getTime() + CALL_MS + REVEAL_MS).toISOString();
  if (phase === 'revealed') {
    const other = await getUser(otherOf(intro, uid));
    v.name = other.profile?.basics?.first_name?.value || '';
  }
  return v;
}

// Everything below changes something. Each works on the record as it is at that moment, not on one read earlier.
const change = (id, fn) => exclusive(async () => {
  const intro = await getIntro(id);
  return intro ? fn(intro) : false;
});

/** Spend one credit per person on a mutual yes. $3 buys two credits. */
async function settle(intro) {
  if (intro.status !== 'pitched' || intro.answers[intro.a] !== 'yes' || intro.answers[intro.b] !== 'yes') return;
  for (const uid of [intro.a, intro.b]) {
    if (intro.paid[uid] || !(await userExists(uid))) continue;
    const u = await getUser(uid);
    if (u.credits > 0) { u.credits -= 1; await saveUser(u); intro.paid[uid] = true; }
  }
}
export const settleAllFor = (uid) => exclusive(async () => {
  for (const i of await listIntros()) if (involves(i, uid)) { await settle(i); await saveIntro(i); }
});

export const answer = (id, uid, value) => change(id, async (intro) => {
  if (phaseFor(intro, uid) !== 'pitch') return false;
  intro.answers[uid] = value;
  await settle(intro);
  await saveIntro(intro);
  return true;
});
export const reveal = (id, uid, value) => change(id, async (intro) => {
  if (phaseFor(intro, uid) !== 'reveal_ask') return false;
  intro.reveal[uid] = value;
  await saveIntro(intro);
  return true;
});
export const acknowledge = (id, uid) => change(id, async (intro) => {
  if (!['passed', 'unrevealed', 'revealed', 'cancelled', 'closed'].includes(phaseFor(intro, uid))) return false;
  intro.ack[uid] = true;
  await saveIntro(intro);
  return true;
});
/** Founder: stop an introduction and give back any credit that was spent on it. */
export const cancel = (id) => change(id, async (intro) => {
  if (intro.paid[intro.a] && intro.paid[intro.b]) intro.bothPaid = true; // kept for `founder stats`
  for (const uid of [intro.a, intro.b]) {
    if (intro.paid[uid] && await userExists(uid)) { const u = await getUser(uid); u.credits += 1; await saveUser(u); }
  }
  intro.paid = {};
  intro.status = 'cancelled';
  await saveIntro(intro);
  return true;
});
export const callOver = (intro, now = Date.now()) => !!intro.call && now > new Date(intro.call.at).getTime() + CALL_MS;
/** Close an introduction for both people without returning credits. Nothing about the other is shown any more. */
export const end = (id) => change(id, async (intro) => {
  intro.status = 'ended';
  await saveIntro(intro);
  return true;
});
/** When someone deletes their data, anything in progress with them ends for the other person too. */
export const withdraw = (uid) => exclusive(async () => {
  for (const i of await listIntros()) {
    if (!involves(i, uid)) continue;
    if (i.status === 'proposed') { await dropIntro(i.id); continue; }
    if (i.status === 'pitched') await (callOver(i) ? end(i.id) : cancel(i.id));
    // What was written about them, and what they said, goes too. Only the bare yes/no record is left.
    await saveIntro({ ...(await getIntro(i.id)), pitch: {}, rationale: '', risks: '', feedback: {} });
  }
});
/** May `viewer` see the photo of the other person in this introduction? */
export const maysee = (intro, viewer) => phaseFor(intro, viewer) === 'revealed';

/** The introduction this person has had a call for and not yet talked to the matchmaker about. */
export async function debriefDue(uid, now = Date.now()) {
  return (await listIntros()).find((i) => involves(i, uid) && i.status === 'pitched' && i.call
    && now > new Date(i.call.at).getTime() + CALL_MS && !i.debrief[uid]) || null;
}
