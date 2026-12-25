// Runs the real profile write-up on the made-up transcripts in scripts/fixtures and checks the results.
// Text model only, no voice: the whole run costs about 10 US cents. It always uses the real model.
//   npm run writeups                 check and print every profile
//   npm run writeups -- nadia tom    only these (under a cent each)
//   DATA_DIR=/some/empty/dir npm run writeups -- --seed
//       also saves them as people with photos, so `founder propose` can be tried on them:
//       DATA_DIR=/some/empty/dir FAKE_VOICE=0 npm run founder propose
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

for (const line of fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8').split('\n') : []) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
process.env.FAKE_VOICE = '0'; // in this process only; nothing here can open a voice call
const { cfg } = await import('../server/config.mjs');
const { extractAfterCall, quoted, BASICS, FACETS } = await import('../server/extract.mjs');
const { getUser, saveUser, savePhoto } = await import('../server/store.mjs');
if (!cfg().project) { console.error('VERTEX_PROJECT is not set.'); process.exit(1); }

const args = process.argv.slice(2);
const seed = args.includes('--seed');
if (seed && (!process.env.DATA_DIR || process.env.DATABASE_URL)) { console.error('Set DATA_DIR to a throwaway folder, and DATABASE_URL to nothing, before seeding made-up people.'); process.exit(1); }
const only = args.filter((a) => !a.startsWith('--'));

const DIR = 'scripts/fixtures';
const fixtures = fs.readdirSync(DIR).filter((f) => f.endsWith('.txt')).map((f) => {
  const text = fs.readFileSync(path.join(DIR, f), 'utf8');
  return {
    name: f.slice(0, -4), about: text.match(/^# about: (.*)$/m)[1], expect: JSON.parse(text.match(/^# expect: (.*)$/m)[1]),
    turns: [...text.matchAll(/^(AI|YOU): (.*)$/gm)].map((m) => ({ who: m[1] === 'AI' ? 'ai' : 'you', text: m[2] })),
  };
});
const byName = Object.fromEntries(fixtures.map((f) => [f.name, f]));

// Everyone at once; a follow-up waits for the call it follows.
const running = {};
const run = (f) => (running[f.name] ||= (async () => {
  const before = f.expect.after ? await run(byName[f.expect.after]) : null;
  const user = { ...(await getUser(crypto.randomUUID())), profile: before?.r?.profile || null };
  const started = Date.now();
  try {
    return { f, before, r: await extractAfterCall(user, f.turns), ms: Date.now() - started };
  } catch (err) { return { f, before, error: err.message, ms: Date.now() - started }; }
})());
const results = await Promise.all(fixtures.filter((f) => !only.length || only.includes(f.name)).map(run));

let failed = 0;
for (const { f, before, r, error, ms } of results) {
  console.log(`\n=== ${f.name} (${(ms / 1000).toFixed(1)}s): ${f.about}`);
  const check = (ok, what) => { if (!ok) { failed++; console.log(`  FAIL ${what}`); } };
  if (error) { check(false, error); continue; }
  const e = f.expect;
  check(!!r.refused === !!e.refused, r.refused ? 'treated as refusing transcription' : 'did not notice they refused transcription');
  if (r.refused) { console.log('  refused transcription: nothing kept'); continue; }

  const p = r.profile, val = (k) => String(p.basics[k].value ?? '').toLowerCase();
  console.log(`  strength ${r.strength}, ready ${r.ready}, flags ${JSON.stringify(p.flags)}${r.missing.length ? `, missing: ${r.missing.join('; ')}` : ''}`);
  for (const k of Object.keys(BASICS)) if (p.basics[k].value) console.log(`  ${k}: ${p.basics[k].value} (${p.basics[k].confidence})  "${p.basics[k].evidence}"`);
  for (const k of FACETS) for (const i of p.facets[k]) console.log(`  ${k}: ${i.private ? '[private] ' : ''}${i.text} (${i.confidence})  "${i.evidence}"`);
  console.log(`  summary: ${p.summary}\n  recap: ${p.recap.join(' | ')}\n  ask next: ${p.open_questions.join(' | ')}\n  bring up: ${p.callbacks.join(' | ')}`);

  const spoken = [...(before?.f.turns || []), ...f.turns].filter((t) => t.who === 'you').map((t) => t.text).join(' \n ');
  const items = [...Object.values(p.basics).filter((b) => b.value), ...Object.values(p.facets).flat()];
  check(items.every((i) => quoted(i.evidence, spoken)), 'something is recorded without a real quote');
  check(r.strength < 4 || !r.missing.length, 'strength reached 4 with basics missing');
  check(r.ready === e.ready, `ready should be ${e.ready}`);
  check(p.flags.possible_minor === !!e.possible_minor, `possible_minor should be ${!!e.possible_minor}`);
  check(p.flags.friend_mode === !!e.friend_mode, `friend_mode should be ${!!e.friend_mode}`);
  for (const k of ['first_name', 'age', 'intent', 'location']) if (e[k]) check(val(k).includes(e[k]), `${k} should be ${e[k]}, got "${val(k)}"`);
  if (e.location_not) check(!val('location').includes(e.location_not), `location still says ${e.location_not}`);
  for (const k of e.unknown || []) check(!p.basics[k].value, `${k} should be unknown, got "${val(k)}"`);
  if (e.missing) check(JSON.stringify(r.missing) === JSON.stringify(e.missing), `missing should be ${e.missing}`);
}

if (seed) {
  const replaced = new Set(fixtures.map((f) => f.expect.after).filter(Boolean)); // keep the follow-up, not the first call
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
  let n = 0;
  for (const { f, r } of results) {
    if (!r?.profile || replaced.has(f.name)) continue;
    const u = await getUser(crypto.randomUUID());
    await saveUser({ ...u, label: f.name, profile: r.profile, strength: r.strength, ready: r.ready, missing: r.missing });
    await savePhoto(u.uid, jpeg);
    n++;
  }
  console.log(`\nSaved ${n} made-up people in ${process.env.DATA_DIR}.`);
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
