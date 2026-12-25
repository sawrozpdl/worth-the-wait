# Worth the Wait

A matchmaker you talk to. No forms, no swiping, no photos to browse. You speak with an AI over a few
short calls, it builds a picture of you from what you said, and you are introduced to one person at a
time. You talk to them before either of you sees a photo.

This repository is stage one: a hand-run test with about 120 people, built to prove or kill the idea.

- `docs/PLAN.md` — decisions, research and the kill criteria
- `docs/ROADMAP.md` — what is built, what was tested, what is left
- `docs/STARTER_PROMPT.md` — how to hand this to a new Claude Code session or a new machine
- `CLAUDE.md` — standing context for any agent working here

## Run it

```
cp .env.example .env.local      # FAKE_VOICE=1: simulated voice, no cost
npm install
npm run dev                     # http://127.0.0.1:3000
```

Open `http://127.0.0.1:3000/?nomic` to try a simulated call without a microphone.

Real voice uses Vertex AI and **costs money**. Set `VERTEX_PROJECT`, log in with
`gcloud auth application-default login`, set `FAKE_VOICE=0` and restart. The startup line says
whether voice is simulated or real. Limits are in `.env.example`.

If `npm install` hangs with a certificate error on a Mac, run `scripts/setup-ca.sh` first.

## Running the test as the founder

```
npm run founder invite "ana from the discord" ana@example.com   # prints a private link to send her; email optional
npm run founder people                           # who has talked, how strong their profile is
npm run founder propose                          # the model suggests pairs, with reasons
npm run founder show <id>                        # read both pitches before anyone sees them
npm run founder photo <who>                      # look at each photo; approve needs this
npm run founder approve <id>                     # both people now see their pitch (48 hours)
npm run founder credit <who>                     # they paid $3: two introductions
npm run founder schedule <id> <https link> <time>  # the ten-minute audio call
npm run founder cancel <id>                      # stop it and return credits
npm run founder reports                          # problems people have reported
npm run founder stats                            # the five numbers that decide the test
npm run founder retry                            # write up calls whose write-up failed
```

What each person goes through: invite link → a call or two with the AI → add a photo → read a pitch
and say yes or no → pay → a ten-minute audio call → choose whether to reveal → tell the AI how it
went.

## Checks

```
npx tsc --noEmit
npm run smoke        # one simulated call through the running dev server
npm run flow         # the whole flow, against a separate simulated server (see the file header)
npm run storage      # storage alone, on files or an empty Postgres (see the file header)
npm run mail         # the emails, against a pretend mail server (see the file header)
npm run writeups     # real profile write-ups on made-up transcripts (text only, about 10 cents)
npm run handshake    # proves Vertex access without sending audio
```
