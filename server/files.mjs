// Storage on a laptop: one JSON file per record under data/. Used when DATABASE_URL is not set.
import fs from 'node:fs';
import path from 'node:path';

const root = () => process.env.DATA_DIR || path.join(process.cwd(), 'data');
const file = (kind, id) => path.join(root(), kind, id + '.json');
const photo = (uid) => path.join(root(), 'photos', uid + '.jpg');
const usage = () => path.join(root(), 'usage.json');

function read(f) {
  let text;
  try { text = fs.readFileSync(f, 'utf8'); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
  return JSON.parse(text); // a damaged file is an error, never "nobody here"
}
function write(f, value) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, value);
  fs.renameSync(tmp, f);
}
const json = (v) => JSON.stringify(v, null, 2);

// Next bundles its own copy of this module, so the queue has to live outside it.
const KEY = Symbol.for('worththewait.queue');

export const where = () => `files in ${root()}`;
export const get = async (kind, id) => read(file(kind, id));
export const put = async (kind, id, doc) => write(file(kind, id), json(doc));
export const drop = async (kind, id) => fs.rmSync(file(kind, id), { force: true });
export async function list(kind) {
  let names = [];
  try { names = fs.readdirSync(path.join(root(), kind)); } catch {}
  return names.filter((f) => f.endsWith('.json')).map((f) => read(path.join(root(), kind, f))).filter(Boolean);
}
export const byInvite = async (token) => (await list('users')).find((u) => u.invite === token) || null;

export const getPhoto = async (uid) => { try { return fs.readFileSync(photo(uid)); } catch { return null; } };
export const putPhoto = async (uid, buf) => write(photo(uid), buf);
export const dropPhoto = async (uid) => fs.rmSync(photo(uid), { force: true });

export async function usageOn(day, uid) {
  const d = (read(usage()) || {})[day] || { total: 0, users: {} };
  return { total: d.total, mine: d.users[uid] || 0 };
}
export async function bump(day, uid) {
  const d = (read(usage()) || {})[day] || { total: 0, users: {} };
  d.total += 1;
  d.users[uid] = (d.users[uid] || 0) + 1;
  write(usage(), json({ [day]: d })); // only today is kept
}

/** One change at a time within this process. Unlike Postgres, a change that fails half-way is not undone. */
export function alone(fn) {
  const run = (globalThis[KEY] || Promise.resolve()).then(fn);
  globalThis[KEY] = run.catch(() => {});
  return run;
}
