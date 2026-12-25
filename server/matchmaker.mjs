// Proposes pairs for the founder to approve. Nothing here reaches a member until `approve`.
import { cfg } from './config.mjs';
import { askJson } from './model.mjs';
import { listUsers, hasPhoto, userExists, exclusive } from './store.mjs';
import { busyIn, metBefore, newIntro, saveIntro, listIntros, dropIntro } from './intros.mjs';

const INSTRUCTIONS = `You are the matchmaker for a service that introduces people looking for a long-term partner, one introduction at a time. You are given numbered candidate pairs. Each person is described by a profile built from their own words in voice calls.

For every pair return an object in "pairs":
{"pair": number, "eligible": boolean, "score": number, "rationale": string, "risks": string}

Rules
- "eligible" is false if either person is not who the other is hoping to meet (gender and orientation), if either stated dealbreaker is clearly met by the other, if one wants children and the other does not, if their ages are far outside what either said they want, or if they live far apart and either is unwilling to travel or move. When false, give the reason in "rationale" and set score to 0.
- "score" is 0 to 100: how strongly you would stake your reputation on these two having a good first conversation and a realistic future. Shared values, compatible pace of life, complementary temperaments and aligned intent matter far more than shared hobbies. Be strict: most eligible pairs score under 60.
- "rationale" (for the founder, under 70 words): the specific reasons, citing what each said. Call them A and B.
- "risks" (for the founder, under 40 words): what could make this fail, including anything important that one of them has not said (children, smoking, faith, moving).
- Use only what is in the profiles. Output JSON only: {"pairs": [...]}.`;

const PITCH = `You are a matchmaker telling one member (the reader) about someone you would like them to meet. You are given what the reader hopes for, and what you may share about the other person.

Write 50 to 80 words to the reader, as "you". Call the other person "she", "he" or "they" according to how they identify.
- Open with something vivid and particular about the other person, not with what the reader wants.
- Then connect one or two things about them to what the reader told you.
- Include one honest, ordinary difference between them (pace, habits, tastes, distance). Not a flaw.
- Plain, warm sentences, like a perceptive friend. No exclamation marks, no hype ("perfect", "wonderful", "aligns"), no promises.
- Never give a name, an exact age, a city, or a workplace, and describe work loosely ("works with children", "fixes things for a living"). Never mention appearance.
- Never mention past relationships, health, drinking, religion, or anything either of them finds hard. Do not tell the reader about their own faults.
- Use only what you are given. Invent nothing.

The right tone, about invented people: "She's in her late thirties and the kind of person who brings soup to a neighbour before being asked. You told me you wanted someone who shows up, and that's the word she used too. Her weekends are slow and mostly outdoors. She'll want to talk a disagreement through the same evening, where you'd rather sleep on it. I think you'd have plenty to say to each other." Do not copy its details.

Output JSON only: {"pitch": string}.`;

/** What the judge sees of a person: everything but the name. Only the founder reads what it writes. */
function brief(u) {
  const p = u.profile;
  const name = p.basics.first_name.value;
  const { first_name, ...known } = p.basics;
  const basics = Object.fromEntries(Object.entries(known).map(([k, v]) => [k, v.value]));
  const facets = Object.fromEntries(Object.entries(p.facets).map(([k, items]) => [k, items.map((i) => i.text)]));
  const b = { basics, facets, summary: p.summary, strength: u.strength };
  return name ? JSON.parse(JSON.stringify(b).replaceAll(JSON.stringify(name).slice(1, -1), 'This person')) : b;
}

const ageBand = (value) => {
  const n = Number((String(value || '').match(/\d+/) || [])[0]);
  return n >= 20 ? `${n % 10 < 4 ? 'early' : n % 10 < 7 ? 'mid' : 'late'} ${Math.floor(n / 10) * 10}s` : 'not given';
};
const texts = (u, facet, ok = () => true) => u.profile.facets[facet].filter(ok).map((i) => i.text);

/** One pitch. The writer is never given what the other person said in confidence, so it cannot repeat it. */
async function writePitch(reader, about) {
  const share = (i) => !i.private;
  const b = (u, k) => u.profile.basics[k].value;
  const out = await askJson(PITCH, `THE READER HOPES FOR\n${JSON.stringify({
    drawn_to: texts(reader, 'attraction'), dealbreakers: texts(reader, 'dealbreakers', share),
    cares_about: texts(reader, 'values', share), daily_life: texts(reader, 'lifestyle', share), distance: b(reader, 'distance_openness'),
  })}\n\nWHAT YOU MAY SHARE ABOUT THE OTHER PERSON\n${JSON.stringify({
    identifies_as: b(about, 'gender'), age: ageBand(b(about, 'age')), cares_about: texts(about, 'values', share),
    daily_life: texts(about, 'lifestyle', share), personality: texts(about, 'personality', share), distance: b(about, 'distance_openness'),
  })}`, 0.6);
  if (typeof out?.pitch !== 'string' || out.pitch.length < 40) throw new Error('the pitch came back empty');
  return out.pitch.slice(0, 900);
}

const NUMBERS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy'];
const UNITS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
/** Things in a pitch that would identify the person it describes. A pitch with any of these cannot be sent. */
export function leaks(pitch, about) {
  const v = (k) => String(about.profile?.basics?.[k]?.value || '').trim();
  const has = (w, flags) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, flags).test(pitch);
  const found = [];
  if (v('first_name') && has(v('first_name'), 'u')) found.push('their name');
  const city = v('location').split(',')[0].trim();
  if (city && has(city, 'iu')) found.push('their city');
  const age = Number((v('age').match(/\d+/) || [])[0]);
  const tens = NUMBERS[Math.floor(age / 10) - 2], unit = UNITS[age % 10];
  if (age && (has(String(age), 'u') || (tens && unit && (has(`${tens}-${unit}`, 'iu') || has(`${tens} ${unit}`, 'iu'))))) found.push('their exact age');
  return found;
}

const FAKE_PITCHES = [
  'This is a simulated pitch. They want the same unhurried kind of life you described, they keep their Sundays for being outdoors, and they would rather have an honest argument than a polite silence. One difference: they need more time alone than you do.',
  'This is a simulated pitch. They put family dinners ahead of career moves, the way you said you wished more people did, and they laugh easily. One difference: they like company in the evenings more than you do.',
];
const fakeJudge = (pairs) => ({
  pairs: pairs.map((pr, i) => ({ pair: i + 1, eligible: true, score: 70 - i, rationale: 'Simulated rationale (FAKE_VOICE is on).', risks: 'Simulated.' })),
});

/** Everyone who could be introduced right now. */
export async function pool() {
  const intros = await listIntros();
  return (await listUsers()).filter((u) => u.ready && u.profile && hasPhoto(u) && !u.profile.flags.friend_mode && !busyIn(intros, u.uid));
}

export const kinds = (value) => {
  const v = String(value || '').toLowerCase();
  const out = [];
  if (/\b(wom[ae]n|females?|girls?|lady|ladies)\b/.test(v)) out.push('woman');
  if (/\b(m[ae]n|males?|guys?|boys?)\b/.test(v)) out.push('man');
  if (!out.length || /non.?binary|\bany|either|every|trans|queer|fluid|\bnot\b/.test(v)) return null; // not clear-cut: let the judge read it
  return out;
};
/** False only when it is plain that one of them is not who the other wants to meet. Not left to the model. */
export function couldMeet(a, b) {
  const wants = (x, y) => {
    const seeking = kinds(x.profile.basics.seeking.value), is = kinds(y.profile.basics.gender.value);
    return !seeking || !is || is.some((k) => seeking.includes(k));
  };
  return wants(a, b) && wants(b, a);
}

/** When there are too many pairs to judge at once, share them out so everyone gets considered, differently each time. */
function shareOut(pairs, max) {
  if (pairs.length <= max) return pairs;
  const seen = new Map();
  const turn = (u) => { const n = seen.get(u.uid) || 0; seen.set(u.uid, n + 1); return n; };
  return pairs.map((pair) => ({ pair, r: Math.random() })).sort((x, y) => x.r - y.r)
    .map(({ pair }) => ({ pair, n: turn(pair[0]) + turn(pair[1]) })).sort((x, y) => x.n - y.n)
    .slice(0, max).map(({ pair }) => pair);
}

async function judge(pairs) {
  const text = pairs.map(([a, b], i) => `PAIR ${i + 1}\nA: ${JSON.stringify(brief(a))}\nB: ${JSON.stringify(brief(b))}`).join('\n\n');
  const out = cfg().fake ? fakeJudge(pairs) : await askJson(INSTRUCTIONS, text, 0.2);
  return (Array.isArray(out?.pairs) ? out.pairs : []).filter((r) => r && pairs[r.pair - 1]).map((r) => ({
    a: pairs[r.pair - 1][0], b: pairs[r.pair - 1][1], score: r.eligible ? Math.round(Number(r.score)) || 0 : 0,
    rationale: String(r.rationale || ''), risks: String(r.risks || ''),
  }));
}

/** Judge untried pairs in the pool, write pitches for the best, and save those as proposals. Best first. */
export async function propose({ keep = 5, minScore = 55, maxPairs = 40, perCall = 5 } = {}) {
  const intros = await listIntros();
  const people = (await pool()).sort((x, y) => y.strength - x.strength);
  const pairs = [];
  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      const [a, b] = [people[i], people[j]];
      if (couldMeet(a, b) && !metBefore(intros, a.uid, b.uid)) pairs.push([a, b]);
    }
  }
  const batch = shareOut(pairs, maxPairs);
  const calls = [];
  for (let i = 0; i < batch.length; i += perCall) calls.push(judge(batch.slice(i, i + perCall)));
  const answers = await Promise.allSettled(calls);
  for (const x of answers) if (x.status === 'rejected') console.error(`Some pairs could not be judged: ${x.reason.message}`);
  if (answers.length && answers.every((x) => x.status === 'rejected')) throw new Error('No pairs could be judged. Nothing was changed.');
  const judged = answers.flatMap((x) => x.value || []).sort((x, y) => y.score - x.score);

  const best = judged.filter((r) => r.score >= minScore).slice(0, keep);
  const written = await Promise.allSettled(best.map(async (r) => {
    const [toA, toB] = cfg().fake ? FAKE_PITCHES : await Promise.all([writePitch(r.a, r.b), writePitch(r.b, r.a)]);
    return newIntro(r.a.uid, r.b.uid, { score: r.score, rationale: r.rationale, risks: r.risks, pitch: { [r.a.uid]: toA, [r.b.uid]: toB } });
  }));
  for (const w of written) if (w.status === 'rejected') console.error(`One pair was left out: ${w.reason.message}`);
  const saved = [];
  await exclusive(async () => {
    for (const i of await listIntros()) if (i.status === 'proposed') await dropIntro(i.id); // the new list replaces the old one
    for (const { status, value } of written) { // someone may have deleted their data while the model was reading
      if (status === 'fulfilled' && await userExists(value.a) && await userExists(value.b)) { await saveIntro(value); saved.push(value); }
    }
  });
  return { people: people.length, considered: judged.length, skipped: pairs.length - judged.length, saved, passedOver: judged.filter((r) => !best.includes(r)) };
}
