// Turns a finished call into a profile update, and tries again when that fails.
// State lives on the session record, not in memory: Next bundles its own copy of this module for the
// API routes, and a restart must not leave anyone stuck on "processing".
import { getUser, saveUser, userExists, exclusive } from './store.mjs';
import { getIntro, saveIntro } from './intros.mjs';
import { extractAfterCall } from './extract.mjs';

export const MAX_TRIES = 3;
const RETRY_AFTER_MS = 30 * 1000;
const STALE_MS = 3 * 60 * 1000; // longer than a model call may take; the server must have stopped mid-way

const unwritten = (user) => user.sessions.filter((s) => s.status === 'processing' || s.status === 'failed');

function due(todo, now) {
  const last = todo.at(-1);
  const since = now - new Date(last.triedAt || last.startedAt).getTime();
  return since >= (last.status === 'processing' ? STALE_MS : RETRY_AFTER_MS);
}

/** Take the calls not yet in the profile, so that nobody else writes them up at the same time. */
const claim = (uid, onlyIfDue) => exclusive(async () => {
  if (!(await userExists(uid))) return null;
  const user = await getUser(uid);
  const todo = unwritten(user);
  if (!todo.length || (onlyIfDue && !due(todo, Date.now()))) return null;
  if (onlyIfDue && (todo.at(-1).tries || 0) >= MAX_TRIES) {
    if (todo.at(-1).status !== 'processing') return null;
    for (const s of todo) s.status = 'failed'; // out of attempts: at least let them call again
    await saveUser(user);
    return null;
  }
  for (const s of todo) { s.status = 'processing'; s.tries = (s.tries || 0) + 1; s.triedAt = new Date().toISOString(); }
  await saveUser(user);
  return { user, todo };
});

async function compose(uid, { user, todo }) {
  const ids = todo.map((s) => s.id);
  let result = null;
  try {
    result = await extractAfterCall(user, todo.flatMap((s) => s.turns));
  } catch (err) {
    console.error(`[write-up ${ids.at(-1).slice(0, 8)}] ${err.message}`);
  }
  return exclusive(async () => {
    if (!(await userExists(uid))) return 'gone'; // they deleted everything while we were writing: keep nothing
    const u = await getUser(uid);
    const mine = u.sessions.filter((s) => ids.includes(s.id));
    if (!result) {
      for (const s of mine) s.status = 'failed';
      await saveUser(u);
      return 'failed';
    }
    if (result.refused) { // they said no to being transcribed, so the words go and the consent is withdrawn
      for (const s of mine) { s.status = 'refused'; s.turns = []; }
      u.consentAt = null;
      await saveUser(u);
      return 'refused';
    }
    Object.assign(u, { profile: result.profile, strength: result.strength, ready: result.ready, missing: result.missing });
    for (const s of mine) s.status = 'done';
    await saveUser(u);
    for (const s of mine) {
      const intro = s.debriefFor && await getIntro(s.debriefFor);
      if (intro) { intro.debrief[uid] = s.id; intro.feedback[uid] = result.feedback || ''; await saveIntro(intro); }
    }
    return 'done';
  });
}
const storageFailed = (err) => { console.error(`[write-up] could not save: ${err.message}`); return 'failed'; };

/** Write up every call not yet in the profile, oldest first. Never throws. Returns 'done', 'refused', 'failed' or 'gone'. */
export async function writeUp(uid) {
  try {
    const work = await claim(uid, false);
    return work ? await compose(uid, work) : 'done';
  } catch (err) { return storageFailed(err); }
}

/** Called whenever the person opens the app. Starts another attempt if one is due; does not wait for it to finish. */
export async function retryIfDue(uid) {
  if (!unwritten(await getUser(uid)).length) return;
  const work = await claim(uid, true);
  if (work) compose(uid, work).catch(storageFailed);
}
