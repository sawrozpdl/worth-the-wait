// Introductions: one pair, proposed by the model, approved by the founder, then walked through
// pitch -> both yes -> both paid -> blind call -> reveal. One JSON file each under data/intros.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cfg } from './config.mjs';
import { getUser, saveUser, userExists, readJson, writeJson } from './store.mjs';

const DIR = path.join(process.env.DATA_DIR || path.join(process.cwd(), 'data'), 'intros');
const ID = /^[0-9a-f]{12}$/;
const DECIDE_MS = 48 * 3600 * 1000;   // time to answer a pitch
const CALL_MS = 15 * 60 * 1000;       // after this the call counts as over

export const validIntroId = (id) => typeof id === 'string' && ID.test(id);
export const getIntro = (id) => (validIntroId(id) ? readJson(path.join(DIR, id + '.json'), null) : null);
export const saveIntro = (intro) => writeJson(path.join(DIR, intro.id + '.json'), intro);
export const dropIntro = (id) => validIntroId(id) && fs.rmSync(path.join(DIR, id + '.json'), { force: true });
export function listIntros() {
  let files = [];
  try { files = fs.readdirSync(DIR); } catch {}
  return files.filter((f) => f.endsWith('.json')).map((f) => getIntro(f.slice(0, -5))).filter(Boolean)
    .sort((x, y) => x.createdAt.localeCompare(y.createdAt));
}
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
  const expired = now > new Date(intro.pitchedAt).getTime() + DECIDE_MS;
  if (!mine) return expired ? 'gone' : 'pitch';
  if (theirs === 'no' || (!theirs && expired)) return 'passed';
  if (!theirs) return 'waiting';
  if (!intro.paid[uid]) return 'pay';
  if (!intro.paid[other]) return 'waiting_pay';
  if (!intro.call) return 'scheduling';
  if (now < new Date(intro.call.at).getTime() + CALL_MS) return 'call';
  const rm = intro.reveal[uid], rt = intro.reveal[other];
  if (!rm) return 'reveal_ask';
  if (rm === 'no' || rt === 'no') return 'unrevealed';
  return rt ? 'revealed' : 'reveal_wait';
}

export const currentIntro = (uid) => listIntros().find((i) => phaseFor(i, uid) !== 'gone') || null;
/** Someone with an introduction in progress is not offered to anyone else. */
export const isBusy = (uid) => listIntros().some((i) =>
  involves(i, uid) && i.status === 'pitched' && !['gone', 'passed', 'unrevealed'].includes(phaseFor(i, uid)) && !i.ack[uid]);
/** Were these two ever actually introduced? A proposal the founder has not sent does not count. */
export const metBefore = (a, b) => listIntros().some((i) => i.status !== 'proposed' && involves(i, a) && involves(i, b));

/** What the browser is allowed to know. The other person's name appears only after a mutual reveal. */
export function viewFor(intro, uid) {
  const phase = phaseFor(intro, uid);
  const v = { id: intro.id, phase };
  if (phase === 'pitch') {
    v.pitch = intro.pitch[uid] || '';
    v.decideBy = new Date(new Date(intro.pitchedAt).getTime() + DECIDE_MS).toISOString();
  }
  if (phase === 'pay') v.payLink = cfg().paymentLink;
  if (phase === 'call' || phase === 'revealed') { v.callAt = intro.call.at; v.callUrl = intro.call.url; }
  if (phase === 'revealed') {
    const other = getUser(otherOf(intro, uid));
    v.name = other.profile?.basics?.first_name?.value || '';
  }
  return v;
}

/** Spend one credit per person on a mutual yes. $3 buys two credits. */
export function settle(intro) {
  if (intro.status !== 'pitched' || intro.answers[intro.a] !== 'yes' || intro.answers[intro.b] !== 'yes') return intro;
  for (const uid of [intro.a, intro.b]) {
    if (intro.paid[uid] || !userExists(uid)) continue;
    const u = getUser(uid);
    if (u.credits > 0) { u.credits -= 1; saveUser(u); intro.paid[uid] = true; }
  }
  return intro;
}
export function settleAllFor(uid) {
  for (const i of listIntros()) if (involves(i, uid)) saveIntro(settle(i));
}

export function answer(intro, uid, value) {
  if (phaseFor(intro, uid) !== 'pitch') return false;
  intro.answers[uid] = value;
  saveIntro(settle(intro));
  return true;
}
export function reveal(intro, uid, value) {
  if (phaseFor(intro, uid) !== 'reveal_ask') return false;
  intro.reveal[uid] = value;
  saveIntro(intro);
  return true;
}
export function acknowledge(intro, uid) {
  if (!['passed', 'unrevealed', 'revealed', 'cancelled'].includes(phaseFor(intro, uid))) return false;
  intro.ack[uid] = true;
  saveIntro(intro);
  return true;
}
/** Founder: stop an introduction and give back any credit that was spent on it. */
export function cancel(intro) {
  for (const uid of [intro.a, intro.b]) {
    if (intro.paid[uid] && userExists(uid)) { const u = getUser(uid); u.credits += 1; saveUser(u); }
  }
  intro.paid = {};
  intro.status = 'cancelled';
  saveIntro(intro);
}
/** When someone deletes their data, anything in progress with them ends for the other person too. */
export function withdraw(uid) {
  for (const i of listIntros()) {
    if (!involves(i, uid)) continue;
    if (i.status === 'proposed') dropIntro(i.id); else if (i.status === 'pitched') cancel(i);
  }
}
/** May `viewer` see the photo of the other person in this introduction? */
export const maysee = (intro, viewer) => phaseFor(intro, viewer) === 'revealed';

/** The introduction this person has had a call for and not yet talked to the matchmaker about. */
export function debriefDue(uid, now = Date.now()) {
  return listIntros().find((i) => involves(i, uid) && i.status === 'pitched' && i.call
    && now > new Date(i.call.at).getTime() + CALL_MS && !i.debrief[uid]) || null;
}
