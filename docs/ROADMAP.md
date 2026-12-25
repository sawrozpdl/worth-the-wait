# Roadmap

Last updated 2026-12-25. Stage one is the hand-run test described in `docs/PLAN.md`. This file says
what exists, what was actually verified, and what is left, in the order it should be done.

## Done

| Piece | State |
|---|---|
| Research, roast, approved plan | `docs/PLAN.md` |
| Four design prototypes | `design/`; **Ember chosen** |
| Voice call (relay to Vertex AI Live, captions, timer, orb) | Built. Simulated calls verified. Real: handshake only |
| Matchmaker persona: first call, follow-up, debrief | Built. Never heard on a real call |
| Post-call profile write-up, strength 1–10, readiness | Built. Real model checked on 12 made-up transcripts (`npm run writeups`). Never run on a real call |
| Failed or interrupted write-ups are tried again (3 times), or by `founder retry` | Built, covered by `npm run flow` |
| Quotes checked in code; refusing transcription keeps nothing; possible minors cannot call | Built; the first two by `npm run writeups`, the last by `npm run flow` |
| Spending guards | Built: 9 min/call, 3 calls/person/day, 6/day total, 45 min/person, 1 at a time, 90 s idle hang-up |
| Hidden photo, served only after mutual reveal | Built, covered by `npm run flow` |
| Invite links and invite-only mode | Built, covered by `npm run flow` |
| Founder tools: invite, people, propose, show, approve, credit, schedule, cancel, retry, adult | Built. `propose` run with the real model on 7 made-up people |
| Introduction screens: pitch, waiting, pay, call, reveal, revealed | Built, checked in desktop Chrome |
| Delete everything | Built, covered by `npm run flow` |

**Never tested:** a real spoken call; any real phone; write-ups or proposals from real people's words
(only made-up ones); more than three people using it at once. Production mode has only been run on the
laptop, in simulation (`next build`, then `npm run flow` against it).

## Where the build differs from the plan (and why)

- **Audio is relayed through our server**, not browser-direct. Vertex cannot issue browser tokens.
- **Calls are 9 minutes, not 15–20.** Vertex connections end near 10 minutes without session
  resumption, and resumption makes Google cache audio.
- **Gemini does the text work** (`gemini-2.5-flash`), not Claude: no Anthropic key was available.
  `server/model.mjs` is the one place to swap.
- **Invite links instead of Google/Apple sign-in**, and **a tap for 18+** on the consent screen.
- **One photo**, no selfie or identity check.
- **Payment is recorded by hand** (`founder credit`), refunds are credits.
- **The pitch is read, not spoken; no email.** The founder tells people to open the app.
- **Plain CSS**, and **local JSON files** instead of Supabase.

## Next: what stands between this and the first invited person

Do these in order. Each has a check that says it is finished.

### 1. A real call, and its real cost  *(needs the founder at the microphone)*

Set `FAKE_VOICE=0` in `.env.local`, restart, and have the founder hold a real first call and a
follow-up. The agent must not hold real conversations itself.

- Confirm: the AI speaks first and discloses it is an AI; asks consent before anything personal;
  interrupting it works (playback stops); the one-minute warning lands; idle hang-up fires; the
  transcript is saved with both sides; the write-up produces sensible fields with real quotes.
- Read the server log line for each call (`seconds` and `usageMetadata`) and work out cost per
  call. The plan estimated $1–3 per completed first call; a forum report says per-turn re-billing
  inflates Live cost. Write the measured number into this file.
- Tune `server/persona.mjs` from what the founder heard (too many questions, too slow, too
  therapist-like are the likely notes). Pick a voice (`LIVE_VOICE`).
- Repeat on an iPhone in Safari and an Android phone in Chrome. Mobile Safari audio (autoplay,
  sample rate, the mic stopping when the screen locks) is the most likely place for bugs in
  `lib/voice.ts`.
- **Done when:** two real calls complete on each phone and the cost per call is written down.

### 2. Real profile write-ups and real proposals  *(built and run; the founder still has to read them)*

`npm run writeups` runs the real write-up on the 12 transcripts in `scripts/fixtures/` (seven adults,
a follow-up that contradicts the first call, a possible minor, a friendship-seeker, a refusal, a very
short call) and checks them. To try proposals on the same made-up people:

```
DATA_DIR=/some/empty/dir npm run writeups -- --seed
DATA_DIR=/some/empty/dir FAKE_VOICE=0 npm run founder propose
```

What running it for real changed:

- Anything without a genuine quote from the member is dropped in code, not only asked for in the prompt.
- Facts told in confidence (past relationships, health, sobriety, religion, family trouble) are marked
  `private`. The pitch writer is not given anything so marked, nor the other person's name, and
  `approve` refuses a pitch containing a name, city or exact age. The marking is the model's judgement
  and misses some ("working on asking for things earlier" got through once), so **read every pitch**.
- Who wants to meet whom is decided in code (`couldMeet`). The model twice called a woman who wants to
  meet women eligible for a man.
- Pairs are judged five per call, side by side. With all 21 in one call the scores wandered and good
  pairs went missing; four runs in a row now give the same three pairs.
- Signs of being under 18 are also checked in code (`soundsUnder18`): the model missed an obvious case
  once in four runs. A wrong hit only pauses the person until `founder adult <who>`.
- A failed model call is tried once more. One proposal run died part-way, probably on a single bad reply (the error was not captured).
- Measured cost, estimated at $0.30/$2.50 per million tokens in/out: about 1 cent per write-up, about
  2 cents to judge seven pairs, plus the pitches. Check the billing page before relying on it.
- `propose` judges at most 40 pairs a run, shared out evenly and at random, so with a large pool run it
  more than once. Raising `maxPairs` in `server/matchmaker.mjs` costs more per run.

- **Done when:** the founder has read the output of both commands and is happy with the profiles and
  the tone of the pitches.

### 3. A real database and a host

Nothing can be shared while it lives on a laptop.

- **Database.** `server/store.mjs` and `server/intros.mjs` are the only modules that touch disk;
  every caller goes through their exported functions. They are synchronous, so moving to Postgres
  means making those functions async and awaiting them in `live.mjs`, `matchmaker.mjs`, the API
  routes and `scripts/founder.mjs`. The plan named Supabase (Postgres + private storage); tables:
  `users`, `sessions` (with transcript turns), `profiles`, `introductions`, `usage`. Photos go to a
  private bucket, never a public URL. The daily-usage counter and the `active` call counter must
  move to the database or the service must be pinned to one instance.
- **Host.** It needs long-lived WebSockets. Cloud Run in the founder's existing project works
  (WebSockets supported, request timeout up to 60 minutes; set it above the 9-minute call) with
  **max instances = 1** until the counters are shared. Give the service its own service account
  with the Vertex AI User role instead of the founder's personal login. Set `HOST=0.0.0.0`,
  `INVITE_ONLY=1`, `BASE_URL`, `FAKE_VOICE=0`. The `wtw_uid` cookie is
  `Secure` when the host sends `x-forwarded-proto: https` (Cloud Run does).
- **Money safety before going public:** a budget alert on the GCP billing account, and keep
  `DAILY_CALLS_TOTAL` low at first. Confirm with the founder before deploying anything.
- **Done when:** the founder opens an invite link on their phone over https and completes a call.

### 4. What the law and basic decency require before strangers use it

- **EU and UK blocked** at the invite/arrive step, by request country from the host's header. The
  plan decided this to stay out of GDPR special-category data for now.
- **Privacy policy and terms**, linked from the consent screen: what is transcribed, that audio is
  not kept, who reads transcripts (the founder does, to match by hand; say so), deletion, 18+.
  Draft them; the founder needs a lawyer's read (see "Open questions").
- **In-app browsers:** detect Instagram/TikTok/Facebook webviews and ask the person to open the
  link in their real browser; the microphone is unreliable there.
- **Report and safety:** a "Report a problem" link on the call and reveal screens that reaches the
  founder; a short safety note before a pair's call. A `founder photo <who>` command so the founder
  can look at a photo before approving an introduction (there is no moderation today).
- **Flags:** done. `founder people` shows them; a possible minor cannot call until `founder adult <who>`.
  Still open: deciding whether a flagged minor's transcript should be deleted.
- **Done when:** a first-time visitor can read what happens to their data before speaking.

### 5. Telling people something happened

There is no notification of any kind; the founder messages people by hand. For 120 people that is
workable but slow. Add email (the plan chose email over push): collect an address at invite time
(`founder invite <note> <email>`), send on pitch ready, mutual yes, call scheduled, reveal. Any
transactional provider; one small module. Emails must never contain the pitch text or anything
about the other person, only "open the app".

### 6. Taking money

- First find out whether the provider accepts dating services (merchant category 7273 is treated
  as high risk). The founder already uses Dodo Payments in `../morrow`; ask them to check with
  Dodo, then Stripe. This is the founder's task; nothing else here depends on the answer for a
  test this small.
- Until then: `PAYMENT_LINK` + `founder credit <who>` works.
- After: a webhook that calls the same `credits += 2` + `settleAllFor(uid)` path, and real refunds
  on `cancel` instead of credits if the founder wants that.
- The price is $3 for two introductions. It does not cover costs; it is a commitment filter.

### 7. Run the test

- A `founder stats` command that computes the five kill criteria from the data: share of people
  who finish a first call, share who are women, share of pitches with a mutual yes, share of
  mutual-yes pairs that pay, share of paid calls that happen.
- Recruit 100–200 people from the founder's online community with a healthy share of women; the
  founder runs `propose` every few days, approves by hand, schedules calls on any audio-only
  meeting link.
- After four weeks, score against the kill criteria in `docs/PLAN.md` and decide.

## Smaller known gaps

- Profile strength climbs fast: one full call can reach 7 or 8 of 10, which leaves little to grow over
  later calls. Tune `score()` in `server/extract.mjs` after hearing real calls.
- A write-up takes 10 to 20 seconds with the real model, which is a long time to look at one screen.
- A reveal question never expires if one person does not answer; an unanswered revealed
  introduction keeps both people "busy" until they tap "Close this introduction".
- Every call may run the full 9 minutes; the plan wanted 3–5 minute follow-ups. Pass a shorter
  limit for follow-ups once the first two calls are done.
- Consent is recorded once (`consentAt`) and re-stated aloud on later calls, not stored per call.
- The recap is shown as text; the plan wanted it spoken and correctable by voice.
- No text fallback for people who cannot speak aloud.
- No unit tests or linter; `npm run flow` and `npx tsc --noEmit` are the safety net.
- Invite tokens never expire and are not single-use.
- After a reveal the pair only has the same call link. How they stay in touch is undecided.

## After the test passes (stage two)

In-app pair calling; an automatic nightly matcher (SQL filters, then vector retrieval, then a
pairwise model judge); spoken pitch with a voice yes/no; identity-grade verification; friend-matching
for people tagged `friend_mode`; "vouch" calls where a friend describes you; more languages and
community pools; an AI-planned first date for same-city pairs; real sign-in.

## Open questions for the founder

- Lawyer's read on: recording consent across jurisdictions, biometric law if selfies or face checks
  are ever added (Illinois), and the US international-marriage-broker law before any cross-border
  introduction.
- Which payment provider accepts this.
- Keep the 9-minute cap, or accept Google caching audio in exchange for longer calls?
- Whether to switch the text work to Claude (needs an Anthropic key).
- Which community is the first pool, and how its members are told about it.
