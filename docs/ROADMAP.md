# Roadmap

Last updated 2026-12-25. Stage one is the hand-run test described in `docs/PLAN.md`. This file says
what exists, what was actually verified, and what is left, in the order it should be done.

## At a glance

| Step | Where it stands | Waiting for |
|---|---|---|
| 1. A real call | Not started | The founder at the microphone, on a laptop, an iPhone and an Android phone |
| 2. Real write-ups and proposals | Built, run on made-up people | The founder to read the profiles and pitches |
| 3. Database and host | Database code built; nothing deployed | A Postgres account; a yes to Cloud Run with Cloudflare in front, then the deployment files |
| 4. What strangers need first | Built | A lawyer's read, how long data is kept, `CONTACT_EMAIL`, the country header from the host |
| 5. Emails | Built | An email provider and a verified domain |
| 6. Taking money | By hand (`founder credit`) | A payment provider that accepts dating services; then a webhook |
| 7. Run the test | `founder stats` is ready | Steps 1 to 5 |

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
| Founder tools (`npm run founder` lists them) | Built, most of them covered by `npm run flow`. `propose` run with the real model on 7 made-up people |
| Introduction screens: pitch, waiting, pay, call, reveal, revealed | Built, checked in desktop Chrome |
| Storage in Postgres or local files. In Postgres a change is saved whole or not at all | Built. `npm run storage` and `npm run flow` pass on both, against a Postgres 15 on the laptop |
| Stopping the server saves the calls in progress | Built, tried once by hand in simulation |
| The app keeps trying when the server does not answer, and says so when a deletion could not be confirmed | Built, tried once by hand in desktop Chrome |
| Emails that say "open the app" | Built, covered by `npm run mail`. Never sent through a real provider |
| Delete everything | Built, covered by `npm run flow` |
| Region block, privacy pages, reports, photo review, `founder stats` | Built, covered by `npm run flow`; see step 4 for what is left |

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
- **The pitch is read, not spoken.** An email says only to open the app.
- **Plain CSS**.
- **Any Postgres**, not Supabase in particular, and **photos live in the database**, not a storage bucket:
  one password to guard, and a photo is deleted together with its person. Fine for a few hundred people.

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

### 3. A real database and a host  *(database code built; accounts and deployment still to do)*

Nothing can be shared while it lives on a laptop.

- **Database: the code is done, the database itself is not chosen.** Create an empty Postgres and set
  `DATABASE_URL`; the tables are made on first use, in their own schema (`wtw`), with row security on.
  Supabase publishes the `public` schema over the web, so never move them there, and never add `wtw` to
  its exposed schemas. Run `npm run storage` once against the new database **while it is still empty** (it
  refuses to run otherwise, and cleans up after itself).
  - Founder commands work on whichever database `DATABASE_URL` names, and say which at the top of the list.
  - Connections to another machine are always encrypted and the certificate is checked. Supabase signs its
    own, so download its certificate and add `?sslmode=verify-full&sslrootcert=/path/to/it.crt`. Not tried yet.
  - Deleting a person removes them from the tables at once, but the provider's **backups** keep them until
    the backups expire. Find out how long that is and say so on the privacy page.
  - The daily count is shared through the database. The count of calls in progress is still in memory, so
    the service must stay at one instance.
- **Host.** It needs long-lived WebSockets. Cloud Run in the founder's existing project works
  (WebSockets supported, request timeout up to 60 minutes; set it above the 9-minute call) with
  **max instances = 1**, because calls in progress are counted in memory. During a deploy the old and new
  versions can overlap briefly, so for a moment two calls could run instead of one. Give the service its
  own service account with the Vertex AI User role instead of the founder's personal login. Set `HOST=0.0.0.0`, `DATABASE_URL`,
  `INVITE_ONLY=1`, `BASE_URL`, `FAKE_VOICE=0`. The `wtw_uid` cookie is
  `Secure` when the host sends `x-forwarded-proto: https` (Cloud Run does).
- **Money safety before going public:** a budget alert on the GCP billing account, and keep
  `DAILY_CALLS_TOTAL` low at first. Confirm with the founder before deploying anything.
- **Done when:** the founder opens an invite link on their phone over https and completes a call.

### 4. What the law and basic decency require before strangers use it  *(built; needs a lawyer and some settings)*

Built, and covered by `npm run flow` unless noted:

- **EU, EEA and UK closed** to new people (`server/region.mjs`), on the app, the invite link and the call.
  It does nothing until `COUNTRY_HEADER` names a header the host sets and overwrites. **Cloud Run alone is
  not documented to send one:** put a Google load balancer (custom header with `{client_region}`) or
  Cloudflare (`cf-ipcountry`) in front, and make sure the service cannot be reached around it. Once set,
  an unknown country is treated as closed. It goes by network address, so a VPN gets past it; check
  `where` in `founder people`.
- **Privacy, terms and staying-safe pages**, linked from the consent screen. They describe what the code
  does today; change them when it changes. They carry a "draft" line until `POLICY_FINAL=1`.
- **In-app browsers:** the invite is carried over to the real browser instead of being used up. Only
  tested with a pretend Instagram browser, not the real apps.
- **Reports:** "Report a problem" on the profile and introduction screens; `founder reports`, `handled`,
  `end`. Nothing notifies the founder: every founder command prints the number of open reports.
- **Photos:** `founder photo <who>` is required before `approve`, nobody else is served a photo the
  founder has not looked at, and it cannot be swapped during an introduction. `reject-photo` removes one.
- **Deleting** also removes the pitches, reasoning and feedback about that person and the reports they wrote.
- **Flags:** a possible minor cannot call until `founder adult <who>`.

Left for the founder:

- A lawyer's read of the three pages. How long data is kept after the test ends is not stated, because it
  is not decided. Set `CONTACT_EMAIL`.
- Google keeps what passes through its Gemini models for up to 24 hours by default. The privacy page says so. It can be
  turned off for the whole project (`disableCache`), which also affects `../morrow`.
- Whether a flagged minor's transcript should be deleted straight away.
- **Done when:** a first-time visitor can read what happens to their data before speaking, and a lawyer has
  read it too.

### 5. Telling people something happened  *(built; needs an account with an email provider)*

`server/mail.mjs`, covered by `npm run mail` against a pretend mail server. No email has gone through a
real provider yet.

- Sent when: a pitch is ready, both said yes, a call time is set or changed, the call is over, both chose
  to reveal, or an introduction someone had said yes to is cancelled. Every email has the same subject and
  says only that there is something in the app. A "no" is never emailed.
- The founder gives the address with `founder invite <note> <email>`, or later with `founder email`. For
  anyone without one, `approve` and `schedule` say who to tell by hand.
- `approve`, `schedule` and `cancel` send at once. The server sends the rest within five minutes, but only
  while it is running: on Cloud Run set **CPU always allocated** and **min instances = 1**, or a quiet
  service sends nothing until somebody visits.
- A failed email is tried five times; after that `founder intros` says so. An email that bounces later is
  not noticed: look at the provider's own log.
- In simulation nothing goes to a real mail server.

Left for the founder: pick a provider (anything with SMTP: Resend, Postmark, Amazon SES), verify the
sending domain with it, and set `SMTP_URL`, `MAIL_FROM` and `CONTACT_EMAIL`. People stop the emails by
replying, so someone has to read the replies and run `founder email <who> none`.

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

- `founder stats` computes the five kill criteria (`server/stats.mjs`). A first call counts as finished at
  five minutes. If a paid call does not happen, run `founder cancel`: that is how it is counted.
- Recruit 100–200 people from the founder's online community with a healthy share of women; the
  founder runs `propose` every few days, approves by hand, schedules calls on any audio-only
  meeting link.
- After four weeks, score against the kill criteria in `docs/PLAN.md` and decide.

## Smaller known gaps

- Profile strength climbs fast: one full call can reach 7 or 8 of 10, which leaves little to grow over
  later calls. Tune `score()` in `server/extract.mjs` after hearing real calls.
- A write-up takes 10 to 20 seconds with the real model, which is a long time to look at one screen.
- The reveal question closes after 3 days, a revealed pair can be introduced to others after 14, and calls
  last 5 minutes once someone is ready for matching. All three are guesses; adjust them.
- Consent is recorded once (`consentAt`) and re-stated aloud on later calls, not stored per call.
- The recap is shown as text; the plan wanted it spoken and correctable by voice.
- No text fallback for people who cannot speak aloud.
- No unit tests or linter; `npm run flow`, `npm run storage`, `npm run mail` and `npx tsc --noEmit` are the safety net.
- With files (not Postgres), a founder command and the running server can still overwrite each other's change.
- Invite links never expire and work more than once, because they are also how people sign in again.
  `founder link <who>` replaces one that was passed on.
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
