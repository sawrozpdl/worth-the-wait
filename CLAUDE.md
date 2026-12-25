# Worth the Wait

A voice-only AI matchmaker. A person talks to an AI over a few calls; the system builds a structured
profile from what they said; the founder (helped by a model) introduces one pair at a time. No forms,
no swiping, no photo browsing. Photos stay hidden until two people have talked and both agree to reveal.

This file is the standing context for any agent working here. Read these next, in this order:

1. `docs/ROADMAP.md` — what is built, what is left, in what order, with acceptance checks.
2. `docs/PLAN.md` — the approved stage-one plan: founder decisions, research, kill criteria.
3. `README.md` — how to run it and how the founder operates the test.

## Where the project stands

Stage one is a hand-run test with about 120 people from one online community. The goal is to prove
or kill the idea against the kill criteria in `docs/PLAN.md` before building the full product. The
whole stage-one flow works end to end **in simulation** on a laptop. It has never carried a real
spoken call and has never been deployed. It can store data in Postgres, tested only on a laptop. `docs/ROADMAP.md` lists exactly
what stands between this and inviting the first person.

## Rules that are not negotiable

- **Real voice costs the founder real money.** Vertex AI in project `hearth-500309` bills their
  personal card. Develop and test with `FAKE_VOICE=1` (the default). Do not hold real voice
  conversations yourself. A no-audio handshake (`npm run handshake`) and small text-model calls are
  fine. Never loosen the spending guards in `server/config.mjs` without the founder saying so.
- **The browser is not trusted.** It may send microphone audio and "end", nothing else. The persona,
  model, limits and every introduction state change are decided on the server. Keep it that way.
- **A photo or first name is shown to the other person only after both chose to reveal.** The single
  gate is `maysee()` / `viewFor()` in `server/intros.mjs`. Any new route that exposes a person to
  another must go through it. `npm run flow` checks this; keep it passing.
- **Raw audio is never stored.** Only transcripts. No voiceprints, no emotion-from-audio features.
- **An email never says anything about anybody**, the reader included, not even in the subject.
- **The AI says it is an AI**, asks consent to transcription before anything personal, never flirts,
  never promises a match. See `server/persona.mjs`.
- **Adults only.** `possible_minor` from extraction blocks readiness.
- Never commit `.env.local`, `data/`, or any credential. `../morrow` (the founder's other project,
  which owns the GCP project) contains key files; do not read, copy or use them.

## Stack and layout

Next.js 15 (App Router) + React 19 + TypeScript, served by a custom Node server so the voice relay
can share the port. Plain CSS, no Tailwind. Postgres when `DATABASE_URL` is set, otherwise JSON files
under `data/`.

```
server.mjs              custom server: Next + WebSocket upgrade on /api/live
server/config.mjs       settings read from env, including every spending guard
server/store.mjs        people, photos, daily usage, and `exclusive()`; every read and write goes through here
server/files.mjs        storage in local files, the default
server/postgres.mjs     storage in Postgres: tables, the lock, encryption
server/live.mjs         the voice relay: browser <-> here <-> Vertex AI Live; also the simulator
server/persona.mjs      what the matchmaker is told: first call, follow-up, debrief
server/extract.mjs      transcript -> structured profile, strength score, readiness; checks every quote
server/writeup.mjs      runs the write-up after a call, and again if it failed or was cut off
server/model.mjs        one JSON-returning text-model call (Vertex REST)
server/intros.mjs       introductions: phases, privacy gate, credits, cancel, debrief
server/matchmaker.mjs   proposes pairs, then writes both pitches (without names or private facts)
app/page.tsx            the whole client: one state machine over the screens
app/Orb.tsx             the Ember orb (one orb = you; two = an introduction)
server/region.mjs       closes the app to new people in the EU, EEA and UK (needs COUNTRY_HEADER)
server/mail.mjs         emails saying "open the app"; works out who still has to be told what
server/reports.mjs      problems people report
server/stats.mjs        the five kill criteria
app/(info)              privacy, terms, staying safe; keep them true to what the code does
app/api/me              who am I + everything the client needs to render
app/api/photo           upload own photo; fetch own or (after reveal) the other's
app/api/intro           answer a pitch, answer the reveal, dismiss
app/api/report          report a problem
app/i/[token]           invite link: signs the browser in as an invited person
lib/voice.ts            mic capture, WebSocket, playback, level meter
public/capture-worklet.js   resamples the mic to 16 kHz PCM
scripts/founder.mjs     the founder's command line (invite, propose, approve, credit, schedule...)
scripts/flow-test.mjs   end-to-end check of the whole flow against a simulated server
scripts/store-test.mjs  checks storage alone, on files or Postgres
scripts/mail-test.mjs   checks the emails
scripts/writeup-check.mjs   real write-ups on the made-up transcripts in scripts/fixtures
scripts/relay-smoke.mjs one simulated call through a running dev server
scripts/vertex-handshake.mjs  proves Vertex Live access without sending audio
design/                 the four original design prototypes; Ember was chosen
```

## Commands

```
npm run dev         app on http://127.0.0.1:3000 (simulated voice unless FAKE_VOICE=0)
npm run founder     founder tools; run with no arguments for the list
npm run smoke       one simulated call through the running dev server
npm run flow        full flow test; needs its own server and DATA_DIR (see the file header)
npm run storage     storage alone: overlapping changes, undoing, awkward text (needs an empty DATA_DIR or DATABASE_URL)
npm run mail        who is emailed and when, against a pretend mail server (needs an empty DATA_DIR or DATABASE_URL)
npm run writeups    real text model on made-up transcripts, no voice, about 10 cents; run after prompt changes
npm run handshake   real Vertex session open/close, no audio, effectively free
npx tsc --noEmit    type check (there is no linter and no unit-test runner yet)
```

`server/*.mjs` is loaded by Node directly, so **restart the dev server after changing it**. Files
under `app/` hot-reload.

## Things that will trip you up

- **Vertex Live cannot mint browser tokens**, which is why audio is relayed through our server
  instead of connecting browser-direct as the original plan assumed.
- **A Vertex Live connection ends at about 10 minutes** unless session resumption is on, and
  resumption makes Google cache the audio. Calls are capped at 540 s. A first conversation is
  therefore two calls. Revisit only with the founder.
- **Simulation fakes everything**, not only voice: the profile write-up and pair proposals are canned
  when `FAKE_VOICE=1`. Real extraction and proposals
  have only been run on made-up people; `npm run writeups` is how.
- **To change stored data, read, change and save inside one `exclusive()`** (`server/store.mjs`). Saving
  something read outside it silently undoes whatever happened in between. Never wait for a model inside
  one: it holds up every other change in the app.
- **Run one server instance.** `active` call counting in `live.mjs` is in memory. Files are also only safe
  within one process, so with files don't run founder commands that change someone who is on a call.
- **Cookies:** identity is the `wtw_uid` cookie (`SameSite=Lax` so an invite link opened from a chat
  app still signs in). There is no real sign-in.
- On the founder's Mac, Node does not trust the network's certificates. `scripts/setup-ca.sh`
  fixes it; the npm scripts already pass `NODE_EXTRA_CA_CERTS`.

## Voice of the product

Copy is plain, warm, second person, sentence case, no exclamation marks, no hype. The AI is "I".
Errors say what happened and what to do. Look at the existing strings in `app/page.tsx` before
writing new ones. The design language is Ember: warm dark, one breathing orb that gains a layer of
colour per point of profile strength, Young Serif for display and Albert Sans for body.

## Working with the founder

They are a solo founder building this on the side. They decide product questions; ask when a choice
is theirs (pricing, who is invited, legal posture, anything that spends money), and otherwise pick a
sensible default, say what you picked, and keep going. Report honestly what was tested and what was
not: most of this project's risk sits in the untested parts.
