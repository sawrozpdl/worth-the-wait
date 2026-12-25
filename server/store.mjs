// Local JSON store for the test stage. One file per person under data/users.
// Replace with Postgres once sign-in exists; every caller goes through these functions.
import fs from 'node:fs';
import path from 'node:path';
import { cfg } from './config.mjs';

const DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const USERS = path.join(DIR, 'users');
const PHOTOS = path.join(DIR, 'photos');
const USAGE = path.join(DIR, 'usage.json');
const UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const validUid = (uid) => typeof uid === 'string' && UID.test(uid);

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

export function getUser(uid) {
  if (!validUid(uid)) throw new Error('bad uid');
  const blank = {
    uid, createdAt: new Date().toISOString(), consentAt: null,
    profile: null, strength: 0, ready: false, missing: [], voiceSeconds: 0, sessions: [],
    label: '', invite: null, credits: 0, photoAt: null,
  };
  return { ...blank, ...readJson(path.join(USERS, uid + '.json'), {}) };
}
export const userExists = (uid) => validUid(uid) && fs.existsSync(path.join(USERS, uid + '.json'));
export function listUsers() {
  let files = [];
  try { files = fs.readdirSync(USERS); } catch {}
  return files.filter((f) => f.endsWith('.json') && validUid(f.slice(0, -5))).map((f) => getUser(f.slice(0, -5)));
}
export const findByInvite = (token) =>
  (typeof token === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(token) && listUsers().find((u) => u.invite === token)) || null;

// One photo per person, re-encoded by the browser (which also strips location data). Never served
// to anyone else until both people in an introduction have agreed to reveal.
export const photoPath = (uid) => (validUid(uid) ? path.join(PHOTOS, uid + '.jpg') : null);
export const hasPhoto = (uid) => validUid(uid) && fs.existsSync(photoPath(uid));
/** Has the founder looked at the photo that is there now? Nobody else sees it before that. */
export const photoChecked = (user) => hasPhoto(user.uid) && !!user.photoSeenAt && user.photoSeenAt >= (user.photoAt || '');
export function savePhoto(uid, buf) {
  fs.mkdirSync(PHOTOS, { recursive: true });
  fs.writeFileSync(photoPath(uid), buf);
}
export function saveUser(user) {
  writeJson(path.join(USERS, user.uid + '.json'), user);
}
export function deleteUser(uid) {
  if (!validUid(uid)) return;
  fs.rmSync(path.join(USERS, uid + '.json'), { force: true });
  fs.rmSync(photoPath(uid), { force: true });
}

const today = () => new Date().toISOString().slice(0, 10);

export function usageToday(uid) {
  const day = readJson(USAGE, {})[today()] || { total: 0, users: {} };
  return { total: day.total, mine: day.users[uid] || 0 };
}
export function bumpUsage(uid) {
  const d = today();
  const all = readJson(USAGE, {});
  const day = all[d] || { total: 0, users: {} };
  day.total += 1;
  day.users[uid] = (day.users[uid] || 0) + 1;
  writeJson(USAGE, { [d]: day }); // only today is kept
}

/** How long this person's next call may run. Once they are ready for matching, calls are short catch-ups. */
export function callSeconds(user) {
  const c = cfg();
  return user.ready ? Math.min(c.followUpSeconds, c.maxCallSeconds) : c.maxCallSeconds;
}

/** Why this person cannot start a call right now, or null if they can. */
export function blockedReason(user) {
  const c = cfg();
  const u = usageToday(user.uid);
  if (user.profile?.flags?.possible_minor) return 'adults';
  if (u.mine >= c.dailyPerUser || u.total >= c.dailyTotal) return 'daily';
  if (user.voiceSeconds >= c.userBudgetSeconds) return 'budget';
  if (user.sessions.some((s) => s.status === 'processing')) return 'processing';
  return null;
}
