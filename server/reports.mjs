// Problems people report, about an introduction or anything else. Read with `founder reports`.
import crypto from 'node:crypto';
import { exclusive, listDocs, saveDoc, dropDoc } from './store.mjs';

const MAX_OPEN = 10; // per person, so nobody can fill the disk

export const listReports = async () => (await listDocs('reports')).sort((x, y) => x.at.localeCompare(y.at));
export const saveReport = (r) => saveDoc('reports', r);
export const report = (uid, text, intro) => exclusive(async () => {
  const words = typeof text === 'string' ? text.trim().slice(0, 2000) : '';
  if (!words || (await listReports()).filter((r) => r.uid === uid && !r.closedAt).length >= MAX_OPEN) return false;
  await saveReport({
    id: crypto.randomBytes(4).toString('hex'), uid, at: new Date().toISOString(), text: words, closedAt: null,
    intro: intro?.id || null, about: intro ? (intro.a === uid ? intro.b : intro.a) : null,
  });
  return true;
});
/** Deleting your data removes the reports you wrote. Reports other people wrote about you stay. */
export const dropReportsBy = (uid) => exclusive(async () => {
  for (const r of await listReports()) if (r.uid === uid) await dropDoc('reports', r.id);
});
