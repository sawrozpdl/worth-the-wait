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
    "values": [{"text": string, "confidence": number, "evidence": string}],
    "lifestyle": [...], "personality": [...], "history": [...], "dealbreakers": [...], "attraction": [...]
  },
  "summary": string,
  "recap": [string, string, string],
  "open_questions": [string],
  "callbacks": [string],
  "flags": {"possible_minor": boolean, "friend_mode": boolean},
  "intro_feedback": string
}

Rules
- Record only what the member said or clearly implied. Never infer from what the AI said. Never guess.
- "evidence" is a short verbatim quote of the member's own words (under 20 words). If you have no quote, do not record the item.
- "confidence" is 0 to 1: 0.9 stated plainly, 0.6 implied, 0.3 a hint. "value" is null when unknown.
- "intent" value is one of: long_term, casual, friendship, unsure.
- Keep existing items unless the new call contradicts them; if contradicted, keep the newer statement.
- Each facet holds at most 8 items, each a specific observation in under 20 words, not a generic adjective.
- "attraction" is what draws them to someone, in their words. "history" is what past relationships taught them.
- "summary": under 120 words, third person, what a matchmaker should remember.
- "recap": exactly three sentences addressed to the member as "you", each under 16 words, each a specific thing they told you. Warm and plain, no flattery.
- "open_questions": up to three questions worth asking next, most valuable first, covering unknown basics first.
- "callbacks": up to two specific things from this call to bring up next time ("ask how the move to Lisbon went").
- "possible_minor" is true if anything suggests they are under 18. "friend_mode" is true if they want friendship, not romance.
- "intro_feedback": if in THIS call the member talked about an introduction call they had with someone the service chose, say in under 60 words how it went and what it showed about what they want. Otherwise an empty string. Do not carry it over from the existing profile.
- Output JSON only.`;

const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
const str = (v, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Coerce whatever the model returned into the shape the rest of the app relies on. */
export function normalise(raw) {
  const p = { basics: {}, facets: {}, summary: '', recap: [], open_questions: [], callbacks: [], flags: {} };
  for (const k of Object.keys(BASICS)) {
    const b = raw?.basics?.[k] || {};
    const value = b.value === null || b.value === undefined || b.value === '' ? null : str(String(b.value), 80);
    p.basics[k] = { value, confidence: value ? clamp01(b.confidence) : 0, evidence: str(b.evidence, 200) };
  }
  for (const f of FACETS) {
    const items = Array.isArray(raw?.facets?.[f]) ? raw.facets[f] : [];
    p.facets[f] = items
      .map((i) => ({ text: str(i?.text, 200), confidence: clamp01(i?.confidence), evidence: str(i?.evidence, 200) }))
      .filter((i) => i.text && i.evidence).slice(0, 8);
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

/** 1–10. Basics are worth 3 points, the six facets 7. Coverage weighted by confidence. */
export function score(profile) {
  const keys = Object.keys(BASICS);
  const known = keys.filter((k) => profile.basics[k].value && profile.basics[k].confidence >= 0.5);
  const missing = keys.filter((k) => !known.includes(k)).map((k) => BASICS[k]);
  let pts = (known.length / keys.length) * 3;
  for (const f of FACETS) {
    const depth = profile.facets[f].reduce((a, i) => a + i.confidence, 0);
    pts += Math.min(1, depth / 3) * (7 / FACETS.length);
  }
  const strength = Math.max(1, Math.round(pts * 10) / 10);
  return { strength, missing, ready: strength >= 4 && missing.length === 0 && !profile.flags.possible_minor };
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

/** Returns { profile, strength, ready, missing }. Throws if the model call fails. */
export async function extractAfterCall(user, turns) {
  const c = cfg();
  const raw = c.fake ? fakeProfile(user.profile, user.sessions.length) : await callModel(user.profile, turns);
  const profile = normalise(raw);
  const feedback = profile.intro_feedback;
  delete profile.intro_feedback;
  return { profile, feedback, ...score(profile) };
}
