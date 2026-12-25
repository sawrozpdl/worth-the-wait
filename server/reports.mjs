// Problems people report, about an introduction or anything else. Read with `founder reports`.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJson, writeJson } from './store.mjs';

const DIR = path.join(process.env.DATA_DIR || path.join(process.cwd(), 'data'), 'reports');
const MAX_OPEN = 10; // per person, so nobody can fill the disk

export function listReports() {
  let files = [];
  try { files = fs.readdirSync(DIR); } catch {}
  return files.filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(DIR, f), null)).filter(Boolean)
    .sort((x, y) => x.at.localeCompare(y.at));
}
export function saveReport(r) { writeJson(path.join(DIR, r.id + '.json'), r); }
export function report(uid, text, intro) {
  const words = typeof text === 'string' ? text.trim().slice(0, 2000) : '';
  if (!words || listReports().filter((r) => r.uid === uid && !r.closedAt).length >= MAX_OPEN) return false;
  saveReport({
    id: crypto.randomBytes(4).toString('hex'), uid, at: new Date().toISOString(), text: words, closedAt: null,
    intro: intro?.id || null, about: intro ? (intro.a === uid ? intro.b : intro.a) : null,
  });
  return true;
}
/** Deleting your data removes the reports you wrote. Reports other people wrote about you stay. */
export function dropReportsBy(uid) {
  for (const r of listReports()) if (r.uid === uid) fs.rmSync(path.join(DIR, r.id + '.json'), { force: true });
}
