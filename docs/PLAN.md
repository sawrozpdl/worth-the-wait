# Worth the Wait — voice-only AI matchmaker (plan v2, post-roast)

## Context

Goal: a matchmaking product with no forms, no swiping and no photo browsing. A person talks to an AI; the system builds a structured profile over a few calls; the AI proposes one match at a time with a spoken explanation. The project folder (`/Users/pewssh/projects/personal/worththewait`) is empty, so this is greenfield.

This plan covers the first stage only: four design-language prototypes, the core voice call, and a hand-run 4-week test with ~120 people that proves or kills the idea before the full product is built.

## Decisions made by the founder

| Topic | Decision |
|---|---|
| Reach | Sign-up open worldwide, English only at first |
| First pool | An online community the founder belongs to (100–200 people) |
| Surface | Mobile web app |
| Intent | Serious relationships first; the AI detects friendship-seekers from conversation and tags them for a later friend mode |
| Match flow | AI pitch → both say yes → both pay → 10-minute blind voice call → photos revealed if both agree |
| Price | $3, paid on mutual yes, covers two introductions; refunded automatically if the other person declines or never shows |
| First contact | In-app voice call |
| Start | Design variations and core call built now, used to run the test with matches made by hand |

## What the research found

- **Validated, not new.** Known (SF, ~$10M, 26-minute voice onboarding, $15 commit fee) and Overtone (Hinge founder, $22.5M, Match Group-backed, NYC) ship nearly this. Both are single US city, native iOS. Bumble and Tinder are adding AI matchmaking.
- **The pain is real.** ~78% of app users report fatigue; Tinder and Bumble payers are falling. Women are overwhelmed by volume and safety risk, men by silence. One introduction at a time addresses both.
- **Fully photo-less fails** (OkCupid's blind day cut traffic 80%; S'More shut down). Hidden photos revealed late is the working compromise.
- **Gemini voice-to-voice holds up.** `gemini-live-1` is GA, cheapest on list price by 4–8x, returns transcripts, and connects from the browser with short-lived tokens. To verify in the first build step: browser transport (WebRTC or WebSocket), the 15-minute session limit, and a forum report that per-turn re-billing inflates cost.
- **Voice is legally sensitive.** Recording consent every session, no voiceprints, no emotion-from-audio, AI disclosure, 18+ gate.

## What the roast changed

Accepted:
- **Sign-in and an 18+ confirmation come before any voice minutes.** Otherwise the token endpoint is an open cost drain and the AI talks intimately with unverified ages.
- **Not a daily call.** One 15–20 minute first call, then short follow-ups only when the AI has specific open questions. Total free voice is capped at about 45 minutes per person before a first introduction. Profile strength still grows across days, as the founder wanted.
- **Blind call before the photo**, so investment comes before the most personal rejection moment.
- **Matching by hand** (Claude proposes, founder approves) until about 500 people. No vector index yet.
- **EU and UK are blocked at sign-up** for now. Collecting orientation or religion from an EU user triggers GDPR immediately, not at introduction time.
- **Flat price everywhere.** Regional pricing is dropped (fee-heavy and a possible problem under the US international-matchmaking law).
- **Email is the notification channel.** Home-screen install rates are too low to rely on web push.
- **Scope cut for stage one:** no automatic matcher, no web push, no multilingual, no in-app pair calling in the test (pairs use a scheduled audio-only meeting link; in-app calling is built in stage two).

Kept against the roast, with the risk stated:
- **Worldwide sign-up.** The roast estimates 50,000+ profiled users before a typical person gets a good match every two months. Mitigation: matches are only promised inside the seeded community pool; everyone else is told plainly they are on a waitlist.
- **$3 for two introductions.** After card fees this nets about $2.60 against an estimated $4–6 to profile and verify one person. It will not cover costs. It is a commitment filter for the test, and the price is revisited with real conversion data.

## Kill criteria for the 4-week test

Stop or rethink if any of these hold:
- fewer than 50% of people who start the first call finish it
- fewer than 30% of participants are women
- fewer than 20% of pitches get a mutual yes
- fewer than half of mutual-yes pairs pay
- fewer than half of paid calls actually happen

## Product flow (stage one)

1. **Arrive.** One screen. One-tap sign-in (Google or Apple) and a tap confirming 18+.
2. **Consent, spoken.** The AI says it is an AI and that the call is transcribed, and asks for a spoken yes. Stored per session. Raw audio is never stored.
3. **First call, 15–20 minutes.** Warm, curious, one question at a time. Covers basics (age, location, who they seek, intent, distance openness) conversationally, then values, lifestyle, history and dealbreakers.
4. **After the call.** Claude reads the transcript and updates the structured profile, with a confidence and a quoted evidence line per field. The user sees their profile visual grow and hears a short "here is what I learned" recap they can correct by voice.
5. **Profile strength, 1–10.** Weighted coverage times confidence across: basics, intent, values, lifestyle, personality, relationship history, dealbreakers, attraction preferences.
6. **Ready for matching** when strength is 4 or more, every basic field is known, and a selfie and one hidden photo are provided. Higher strength gets matched first.
7. **Follow-up calls, 3–5 minutes**, opened by the AI with a callback to something said before and two or three open questions.
8. **Matching by hand.** A script asks Claude to rank candidate pairs and write the rationale; the founder approves each pitch.
9. **Pitch.** Each person hears the AI explain why this person, with no name or photo, and answers yes or no within 48 hours. Delivered by email link back into the app.
10. **Pay.** On mutual yes, both pay $3 (two introductions). Automatic refund or credit if the other declines or does not show.
11. **Blind call, 10 minutes.** Scheduled audio-only link in the test.
12. **Reveal.** Afterwards each says whether to reveal. If both agree, photos and first names unlock together.
13. **Debrief.** Each tells the AI how it went. This is the correction for self-description bias.

## Features after the test passes

- In-app pair calling, automatic nightly matcher (SQL filters → pgvector retrieval → Claude pairwise judge)
- Report and block by voice, safety guidance, ID-grade verification
- Friend-matching mode for those tagged during conversation
- "Vouch" calls where a friend describes you to the AI
- More languages and community pools; text fallback for people who cannot speak aloud
- AI-planned in-person date for same-city pairs

## Architecture (stage one)

- **App:** Next.js (App Router) + TypeScript + Tailwind, phone-first. Audio-reactive visual via Web Audio `AnalyserNode` driving canvas or WebGL.
- **Voice:** Gemini Live `gemini-live-1`, browser-direct, with short-lived tokens from a server route that requires sign-in and enforces the per-user minute budget. Context compression on.
- **Text model:** Claude (`claude-opus-5-5`) for profile extraction, follow-up call planning, pair ranking and pitch writing.
- **Data:** Supabase (Postgres, auth, private storage). Tables: `users`, `sessions`, `transcripts`, `profiles` (JSON with confidence and evidence), `introductions`, `payments`. EU/UK blocked by request country at sign-up.
- **Payments:** web checkout for the $3 pack. First check whether Dodo Payments or Stripe accepts dating services (high-risk merchant category); for the test, a plain payment link is enough.
- **In-app browsers:** detect Instagram and TikTok webviews and prompt to open in the real browser, since the microphone is unreliable there.

## Design language — four prototypes, founder picks one

Each is a self-contained page at `design/<name>/index.html` showing four screens (arrive, in-call, profile growing, pitch and reveal) with a mic-reactive visual and a simulated fallback when the mic is denied.

1. **Ember** — warm dark; one breathing orb that gains coloured layers as the profile deepens; serif display type.
2. **Ink** — cream paper; one continuous line draws an abstract portrait as you talk; the match arrives as a sealed letter.
3. **Constellation** — night sky; each thing you share becomes a star; a match is two constellations overlapping.
4. **Bloom** — bright and playful; a plant grows a little each call; a match is two plants intertwining; chunky rounded type.

Plus `design/index.html` linking all four, and `design/image-prompts.md` with image-generation prompts per direction for marketing illustrations.

## Build order

1. Four design prototypes and the gallery page. **Founder picks one.**
2. Voice spike: token route, browser connection to Gemini Live, a 15-minute call on mobile Safari and Chrome. Measure real cost per call and confirm transport and session limits.
3. Matchmaker persona and call planning prompts; spoken consent; transcript storage.
4. Post-call extraction, profile strength, recap screen in the chosen design.
5. Selfie and hidden photo capture; readiness gate; follow-up calls with minute budget.
6. Founder tools: pair-ranking script, pitch page, payment link, reveal step, debrief call.
7. Run the 4-week test in the seeded community; score against the kill criteria.

## Verification

- **Prototypes:** open each page at phone width; the visual reacts to the mic; all four screens are reachable; works with mic denied.
- **Voice:** complete a 15-minute call on an iPhone and an Android phone; interruption works; transcript saved; consent recorded; token route rejects signed-out and over-budget requests.
- **Extraction:** five seeded transcripts produce the expected fields with evidence quotes; strength reaches 4 only when all basic fields are filled.
- **Flow:** two test accounts go through pitch, payment in test mode, refund on decline, and mutual reveal.
- **Cost:** logged spend per completed first call is compared with the $1–3 estimate.

## Still to verify with a professional or by measurement

- A lawyer's view on recording consent, biometric law for selfies (Illinois), and the US international-matchmaking law before any cross-border introduction
- Payment provider acceptance of dating services
- Real Gemini Live cost per call
