// Proposes pairs for the founder to approve. Nothing here reaches a member until `approve`.
import { cfg } from './config.mjs';
import { askJson } from './model.mjs';
import { listUsers, hasPhoto } from './store.mjs';
import { isBusy, metBefore, newIntro, saveIntro, listIntros, dropIntro } from './intros.mjs';

const INSTRUCTIONS = `You are the matchmaker for a service that introduces people looking for a long-term partner, one introduction at a time. You are given numbered candidate pairs. Each person is described by a profile built from their own words in voice calls.

For every pair return an object in "pairs":
{"pair": number, "eligible": boolean, "score": number, "rationale": string, "risks": string, "pitch_to_a": string, "pitch_to_b": string}

Rules
- "eligible" is false if either person is not who the other is hoping to meet (gender and orientation), if either stated dealbreaker is clearly met by the other, if their ages are far outside what either said they want, or if they live far apart and either is unwilling to travel or move. When false, give the reason in "rationale", set score to 0 and leave the pitches empty.
- "score" is 0 to 100: how strongly you would stake your reputation on these two having a good first conversation and a realistic future. Shared values, compatible pace of life, complementary temperaments and aligned intent matter far more than shared hobbies. Be strict: most eligible pairs score under 60.
- "rationale" (for the founder, under 70 words): the specific reasons, citing what each said.
- "risks" (for the founder, under 40 words): what could make this fail.
- "pitch_to_a" is what person A will read about person B, and "pitch_to_b" the reverse. 50 to 80 words, second person ("you"), warm and plain, in the voice of a matchmaker who knows them both. Say what in B fits what A told you, with one or two concrete details, and one honest difference. No hype, no promises.
- A pitch must NOT include B's name, exact age (say "early thirties"), city (a country or region is fine), employer, or any detail specific enough to identify them. Never mention appearance.
- Use only what is in the profiles. Output JSON only: {"pairs": [...]}.`;

function brief(u) {
  const p = u.profile;
  const basics = Object.fromEntries(Object.entries(p.basics).map(([k, v]) => [k, v.value]));
  const facets = Object.fromEntries(Object.entries(p.facets).map(([k, items]) => [k, items.map((i) => i.text)]));
  return { basics, facets, summary: p.summary, strength: u.strength };
}

function fakeJudge(pairs) {
  return {
    pairs: pairs.map((pr, i) => ({
      pair: i + 1, eligible: true, score: 70 - i, rationale: 'Simulated rationale (FAKE_VOICE is on).', risks: 'Simulated.',
      pitch_to_a: 'This is a simulated pitch. They want the same unhurried kind of life you described, they keep their Sundays for being outdoors, and they would rather have an honest argument than a polite silence. One difference: they need more time alone than you do.',
      pitch_to_b: 'This is a simulated pitch. They put family dinners ahead of career moves, the way you said you wished more people did, and they laugh easily. One difference: they like company in the evenings more than you do.',
    })),
  };
}

/** Everyone who could be introduced right now. */
export function pool() {
  return listUsers().filter((u) => u.ready && u.profile && hasPhoto(u.uid) && !u.profile.flags.friend_mode && !isBusy(u.uid));
}

/** Judge every untried pair in the pool and save the best as proposals. Returns them, best first. */
export async function propose({ keep = 5, minScore = 55, maxPairs = 40 } = {}) {
  for (const i of listIntros()) if (i.status === 'proposed') dropIntro(i.id); // start from a clean slate
  const people = pool().sort((x, y) => y.strength - x.strength);
  const pairs = [];
  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      if (!metBefore(people[i].uid, people[j].uid)) pairs.push([people[i], people[j]]);
    }
  }
  const batch = pairs.slice(0, maxPairs);
  if (!batch.length) return { people: people.length, considered: 0, skipped: 0, saved: [] };
  const text = batch.map(([a, b], i) => `PAIR ${i + 1}\nA: ${JSON.stringify(brief(a))}\nB: ${JSON.stringify(brief(b))}`).join('\n\n');
  const out = cfg().fake ? fakeJudge(batch) : await askJson(INSTRUCTIONS, text, 0.3);
  const saved = [];
  const judged = (Array.isArray(out?.pairs) ? out.pairs : [])
    .filter((r) => r && r.eligible && Number(r.score) >= minScore && batch[r.pair - 1] && r.pitch_to_a && r.pitch_to_b)
    .sort((x, y) => y.score - x.score).slice(0, keep);
  for (const r of judged) {
    const [a, b] = batch[r.pair - 1];
    const intro = newIntro(a.uid, b.uid, {
      score: Math.round(Number(r.score)), rationale: String(r.rationale || ''), risks: String(r.risks || ''),
      pitch: { [a.uid]: String(r.pitch_to_a).slice(0, 900), [b.uid]: String(r.pitch_to_b).slice(0, 900) },
    });
    saveIntro(intro);
    saved.push(intro);
  }
  return { people: people.length, considered: batch.length, skipped: pairs.length - batch.length, saved };
}
