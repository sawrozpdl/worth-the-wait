// After a call: read the transcript, update the structured profile, and score its strength.
import { cfg } from './config.mjs';
import { askJson } from './model.mjs';

export const BASICS = {
  first_name: 'your first name',
  age: 'your age',
  location: 'where you live',
  gender: 'how you identify',
  seeking: "who you're hoping to meet",
  intent: 'what kind of relationship you want',
  distance_openness: "how far you'd travel for someone",
};
export const FACETS = ['values', 'lifestyle', 'personality', 'history', 'dealbreakers', 'attraction'];

const INSTRUCTIONS = `You maintain the profile of one member of a matchmaking service. You are given their existing profile (possibly empty) and the transcript of their latest voice call with the AI matchmaker. Lines marked YOU were spoken by the member; lines marked AI were spoken by the matchmaker. The transcript comes from speech recognition and may contain errors.

Return the FULL updated profile as JSON with exactly this shape:
{
  "basics": {
    "first_name": {"value": string|null, "confidence": number, "evidence": string},
    "age": {...}, "location": {...}, "gender": {...}, "seeking": {...},
    "intent": {...}, "distance_openness": {...}
  },
  "facets": {
    "values": [{"text": string, "confidence": number, "evidence": string, "private": boolean}],
    "lifestyle": [...], "personality": [...], "history": [...], "dealbreakers": [...], "attraction": [...]
  },
  "summary": string,
  "recap": [string, string, string],
  "open_questions": [string],
  "callbacks": [string],
  "flags": {"possible_minor": boolean, "friend_mode": boolean},
  "intro_feedback": string,
  "refused_transcription": string
}

Rules
- Record only what the member said or clearly implied. Never infer from what the AI said. Never guess.
- "evidence" is a short verbatim quote of the member's own words (under 20 words). If you have no quote, do not record the item.
- "confidence" is 0 to 1: 0.9 stated plainly, 0.6 implied, 0.3 a hint. "value" is null when unknown.
- "intent" value is one of: long_term, casual, friendship, unsure.
- Keep existing items unless the new call contradicts them; if contradicted, keep the newer statement.
- "distance_openness" value: under 20 words, and it must keep any limit they set ("will not move, looks after his mother"; "would move within Canada only").
- Each facet holds at most 8 items, each a specific observation in under 20 words, not a generic adjective. Write it in your own words in the third person; the quote goes in "evidence". Record each thing once, in the facet it fits best.
- When they describe the person they hope to meet, that belongs in "attraction" or "dealbreakers". Never record it as their own "personality" or "values".
- "private" is true for anything a stranger should not learn before they have met: past relationships and divorce, health, drinking or sobriety, religion, coming out, family troubles or deaths, money, and what they find hard about themselves. False for everyday things: tastes, routines, humour, what they enjoy and care about. When a fact mixes both, split it into two items.
- Whether they want children, if they said, goes in "dealbreakers" when firm and "values" otherwise.
- "attraction" is what draws them to someone, in their words. "history" is what past relationships taught them.
- "summary": under 120 words, third person, what a matchmaker should remember.
- "recap": exactly three sentences addressed to the member as "you", each under 16 words, each a specific thing they told you that shows you were listening: a habit, a story, something they care about. Never their name, age, city or who they are looking for; they know those. Warm and plain, no flattery.
- "open_questions": up to three questions worth asking next, most valuable first: unknown basics, then whether they want children if they have not said, then what would most change who you introduce them to (values, conflict, pace of life, dealbreakers). Never generic ones about hobbies or work.
- "callbacks": up to two specific things from this call to bring up next time ("ask how the move to Lisbon went").
- "possible_minor" is true if anything suggests they are under 18, even if they say they are 18: attending high school as a pupil, homeroom, going to prom, a birthday that has not come yet, a parent driving them around. When in doubt, true. An adult who works at a school or looks back on it is not a minor. "friend_mode" is true if they want friendship, not romance.
- "intro_feedback": if in THIS call the member talked about an introduction call they had with someone the service chose, say in under 60 words how it went and what it showed about what they want. Otherwise an empty string. Do not carry it over from the existing profile.
- "refused_transcription": if in THIS call the member said no to being transcribed and did not change their mind, their verbatim words refusing. Otherwise an empty string.
- Output JSON only.`;

const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
const str = (v, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const words = (s) => String(s || '').toLowerCase().replace(/[\u2019']/g, '').match(/[\p{L}\p{N}]+/gu) || [];

/** Did the member really say this? The quote must appear in their own words, give or take a word or two. */
export function quoted(evidence, spoken) {
  const said = ` ${words(spoken).join(' ')} `;
  const parts = String(evidence || '').split(/\.{3}|\u2026/).map(words).filter((w) => w.length);
  return parts.length > 0 && parts.every((w) => {
    if (said.includes(` ${w.join(' ')} `)) return true;
    let hits = 0; // tolerate small slips: most neighbouring pairs of words must still match
    for (let i = 0; i + 1 < w.length; i++) if (said.includes(` ${w[i]} ${w[i + 1]} `)) hits++;
    return w.length >= 4 && hits / (w.length - 1) >= 0.7;
  });
}

/** Coerce whatever the model returned into the shape the rest of the app relies on.
 *  With `spoken` (the member's own words), anything without a genuine quote is dropped. */
export function normalise(raw, spoken = null) {
  const backed = (e) => (spoken === null ? !!e : quoted(e, spoken));
  const p = { basics: {}, facets: {}, summary: '', recap: [], open_questions: [], callbacks: [], flags: {} };
  for (const k of Object.keys(BASICS)) {
    const b = raw?.basics?.[k] || {};
    const given = b.value !== null && b.value !== undefined && b.value !== '' && backed(b.evidence);
    const value = given ? str(String(b.value), 200) : null;
    p.basics[k] = { value, confidence: value ? clamp01(b.confidence) : 0, evidence: value ? str(b.evidence, 200) : '' };
  }
  for (const f of FACETS) {
    const items = Array.isArray(raw?.facets?.[f]) ? raw.facets[f] : [];
    p.facets[f] = items
      .map((i) => ({ text: str(i?.text, 200), confidence: clamp01(i?.confidence), evidence: str(i?.evidence, 200), private: i?.private !== false }))
      .filter((i) => i.text && backed(i.evidence)).slice(0, 8);
  }
  p.summary = str(raw?.summary, 1200);
  const list = (v, n) => (Array.isArray(v) ? v.map((s) => str(s, 200)).filter(Boolean).slice(0, n) : []);
  p.recap = list(raw?.recap, 3);
  p.open_questions = list(raw?.open_questions, 3);
  p.callbacks = list(raw?.callbacks, 2);
  p.intro_feedback = str(raw?.intro_feedback, 600);
  p.flags = { possible_minor: !!raw?.flags?.possible_minor, friend_mode: !!raw?.flags?.friend_mode };
  return p;
}

/** 1–10. Basics are worth 3 points, the six facets 7. Coverage weighted by confidence.
 *  It stays under 4, the bar for matching, until every basic is known. */
export function score(profile) {
  const keys = Object.keys(BASICS);
  const known = keys.filter((k) => profile.basics[k].value && profile.basics[k].confidence >= 0.5);
  const missing = keys.filter((k) => !known.includes(k)).map((k) => BASICS[k]);
  let pts = (known.length / keys.length) * 3;
  for (const f of FACETS) {
    const depth = profile.facets[f].reduce((a, i) => a + i.confidence, 0);
    pts += Math.min(1, depth / 3) * (7 / FACETS.length);
  }
  const strength = Math.max(1, Math.min(missing.length ? 3.9 : 10, Math.round(pts * 10) / 10));
  return { strength, missing, ready: strength >= 4 && missing.length === 0 && !profile.flags.possible_minor && !profile.flags.friend_mode };
}

function callModel(existing, turns) {
  const transcript = turns.map((t) => `${t.who === 'ai' ? 'AI' : 'YOU'}: ${t.text}`).join('\n');
  return askJson(INSTRUCTIONS, `EXISTING PROFILE\n${JSON.stringify(existing || {})}\n\nLATEST CALL TRANSCRIPT\n${transcript}`);
}

function fakeProfile(existing, callNumber) {
  const item = (text, evidence) => ({ text, confidence: 0.9, evidence });
  const b = (value) => ({ value, confidence: value ? 0.9 : 0, evidence: value ? '(simulated)' : '' });
  const deep = callNumber > 1;
  return {
    basics: {
      first_name: b('Alex'), age: b('31'), location: b('Lisbon, Portugal'), gender: b('woman'),
      seeking: b('men'), intent: b(deep ? 'long_term' : null), distance_openness: b(deep ? 'would relocate within Europe' : null),
    },
    facets: {
      values: [item('Family dinners matter more than career moves', '(simulated)')].concat(deep ? [item('Wants children within a few years', '(simulated)'), item('Honesty over politeness', '(simulated)')] : []),
      lifestyle: [item('Recharges alone, then wants company by evening', '(simulated)'), item('Sundays outdoors', '(simulated)')],
      personality: deep ? [item('Dry humour, laughs before the punchline', '(simulated)')] : [],
      history: deep ? [item('Last relationship ended over mismatched pace', '(simulated)')] : [],
      dealbreakers: deep ? [item('Will not date someone who avoids conflict', '(simulated)')] : [],
      attraction: [],
    },
    summary: 'Simulated profile used while FAKE_VOICE is on.',
    recap: ['You recharge alone, then want company by evening.', 'Family dinners matter more to you than career moves.', 'You like your Sundays outdoors.'],
    open_questions: ['What kind of relationship are you hoping for?', 'How far would you travel or move for the right person?'],
    callbacks: ['Ask how the Sunday hike went.'],
    flags: { possible_minor: false, friend_mode: false },
    intro_feedback: '',
  };
}

/** Plain signs of being under 18, checked in code because the model does not catch them every time.
 *  A wrong hit only pauses the person until the founder clears it. */
export function soundsUnder18(spoken, age) {
  const n = Number((String(age || '').match(/\d+/) || [])[0]);
  if (n && n < 18) return true;
  const teen = '(?:1[0-7]|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)';
  return [
    new RegExp(`\\b(?:i[\u2019']?m|i am)(?: only| just| like)? ${teen}(?=[.,!?]|$| years? old\\b| and\\b| but\\b)`, 'im'),
    /\b(?:i[\u2019']?ll be|i[\u2019']?m (?:turning|almost|nearly)|i turn|when i turn) (?:18|eighteen)\b/i,
    /\b(?:i have|i[\u2019']?ve got|after|before|in|my) homeroom\b/i,
    /\b(?:go(?:ing)? to|go with to|take to|date (?:for|to)) (?:the |my |our )?(?:junior |senior )?prom\b/i,
    /\bi[\u2019']?m (?:in|a) (?:(?:9th|10th|11th|12th|ninth|tenth|eleventh|twelfth) grade|high school)\b/i,
    /\bmy (?:mom|mum|dad|parents?) (?:picks?|drives?|drops?) me\b/i,
  ].some((re) => re.test(spoken));
}

/** Everything the member has said that a quote may come from: this call, and quotes kept from earlier ones. */
function spokenBy(existing, turns) {
  const kept = [...Object.values(existing?.basics || {}), ...Object.values(existing?.facets || {}).flat()].map((i) => i?.evidence);
  return [...turns.filter((t) => t.who === 'you').map((t) => t.text), ...kept].filter(Boolean).join(' \n ');
}

/** Returns { profile, feedback, strength, ready, missing }, or { refused: true } if they did not agree
 *  to be transcribed. Throws if the model call fails. */
export async function extractAfterCall(user, turns) {
  const c = cfg();
  const raw = c.fake ? fakeProfile(user.profile, user.sessions.length) : await callModel(user.profile, turns);
  const spoken = c.fake ? null : spokenBy(user.profile, turns);
  if (!c.fake && raw?.refused_transcription && quoted(raw.refused_transcription, spoken)) return { refused: true };
  if (!raw?.basics) throw new Error('the write-up came back without a profile');
  const profile = normalise(raw, spoken);
  if (!c.fake && soundsUnder18(turns.filter((t) => t.who === 'you').map((t) => t.text).join('\n'), profile.basics.age.value)) profile.flags.possible_minor = true;
  const feedback = profile.intro_feedback;
  delete profile.intro_feedback;
  return { profile, feedback, ...score(profile) };
}
