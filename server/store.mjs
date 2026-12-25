// People, photos, introductions, reports and daily usage. Every read and write goes through here, to
// Postgres when DATABASE_URL is set and to local files when it is not.
// To change something: read it, change it and save it inside one `exclusive(...)`. Anything read outside
// may be out of date by the time it is saved, and saving it would undo somebody else's change.
import { AsyncLocalStorage } from 'node:async_hooks';
import { cfg } from './config.mjs';
import * as files from './files.mjs';
import * as postgres from './postgres.mjs';

// Read lazily: Next loads .env files after this module is imported.
const db = () => {
  if (process.env.DATABASE_URL) return postgres;
  // Cloud Run's disk is memory that vanishes with the instance: every profile would be lost without a word.
  if (process.env.K_SERVICE) throw new Error('Set DATABASE_URL: files do not survive on Cloud Run.');
  return files;
};
export const storageIs = () => db().where();

const holding = new AsyncLocalStorage();
/**
 * Run a change with nobody else changing anything meanwhile. Calls inside calls are fine. Keep it short:
 * never wait for a model in here, and never start something that outlives it.
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
export const exclusive = (fn) => (holding.getStore() ? fn() : db().alone(() => holding.run(true, fn)));

const UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const validUid = (uid) => typeof uid === 'string' && UID.test(uid);

const filled = (uid, doc) => ({
  uid, createdAt: new Date().toISOString(), consentAt: null,
  profile: null, strength: 0, ready: false, missing: [], voiceSeconds: 0, sessions: [],
  label: '', email: '', invite: null, credits: 0, photoAt: null, ...doc,
});
/** The person's record, or a blank one if there is none yet. */
export async function getUser(uid) {
  if (!validUid(uid)) throw new Error('bad uid');
  return filled(uid, await db().get('users', uid));
}
export const userExists = async (uid) => validUid(uid) && !!(await db().get('users', uid));
export const listUsers = async () => (await db().list('users')).map((u) => filled(u.uid, u))
  .sort((x, y) => x.createdAt.localeCompare(y.createdAt));
export async function findByInvite(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const u = await db().byInvite(token);
  return u && filled(u.uid, u);
}
export const saveUser = (user) => db().put('users', user.uid, user);
export const deleteUser = (uid) => exclusive(async () => {
  if (!validUid(uid)) return;
  await db().dropPhoto(uid);
  await db().drop('users', uid);
});

// One photo per person, re-encoded by the browser (which also strips location data). Never served
// to anyone else until both people in an introduction have agreed to reveal.
export const hasPhoto = (user) => !!user.photoAt;
/** Has the founder looked at the photo that is there now? Nobody else sees it before that. */
export const photoChecked = (user) => hasPhoto(user) && !!user.photoSeenAt && user.photoSeenAt >= user.photoAt;
export const readPhoto = async (uid) => (validUid(uid) ? db().getPhoto(uid) : null);
export const savePhoto = (uid, buf) => exclusive(async () => {
  const user = await getUser(uid);
  await db().putPhoto(uid, buf);
  await saveUser({ ...user, photoAt: new Date().toISOString(), photoSeenAt: null });
});
export const removePhoto = (uid) => exclusive(async () => {
  await saveUser({ ...(await getUser(uid)), photoAt: null, photoSeenAt: null });
  await db().dropPhoto(uid);
});

// Introductions and reports: what they mean is in intros.mjs and reports.mjs.
export const readDoc = (kind, id) => db().get(kind, id);
export const listDocs = (kind) => db().list(kind);
export const saveDoc = (kind, doc) => db().put(kind, doc.id, doc);
export const dropDoc = (kind, id) => db().drop(kind, id);

const today = () => new Date().toISOString().slice(0, 10);
export const usageToday = (uid) => db().usageOn(today(), uid);
export const bumpUsage = (uid) => exclusive(() => db().bump(today(), uid));

/** How long this person's next call may run. Once they are ready for matching, calls are short catch-ups. */
export function callSeconds(user) {
  const c = cfg();
  return user.ready ? Math.min(c.followUpSeconds, c.maxCallSeconds) : c.maxCallSeconds;
}

/** Why this person cannot start a call right now, or null if they can. */
export async function blockedReason(user) {
  const c = cfg();
  const u = await usageToday(user.uid);
  if (user.profile?.flags?.possible_minor) return 'adults';
  if (u.mine >= c.dailyPerUser || u.total >= c.dailyTotal) return 'daily';
  if (user.voiceSeconds >= c.userBudgetSeconds) return 'budget';
  if (user.sessions.some((s) => s.status === 'processing')) return 'processing';
  return null;
}
