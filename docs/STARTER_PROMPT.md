# Starter prompt

Paste the block below as the first message of a new Claude Code session opened in this repository.
`CLAUDE.md` loads on its own; this message tells the session what to do with it.

```
You're taking over Worth the Wait, a voice-only AI matchmaker I'm building as a solo founder. A
previous session researched the market, wrote and stress-tested a plan with me, built four design
prototypes (I chose Ember), and built the whole stage-one flow. Everything it knew is written down
in this repo so you can carry on as if you had done that work yourself.

Before doing anything, read CLAUDE.md, then docs/ROADMAP.md, then docs/PLAN.md, then skim the code
in server/ and app/page.tsx. The roadmap is the source of truth for what is done, what was actually
tested, and what comes next; the plan holds my product decisions and the kill criteria for the
test. Don't reopen decisions recorded there unless you find a concrete reason, and if you do, tell
me the reason rather than quietly changing course.

Where things stand: the full flow (invite, voice calls, profile write-up, hidden photo, hand
matching, pitch, payment credit, scheduled call, reveal, debrief) works end to end in simulation on
a laptop. It has never carried a real spoken call, never run on a phone, never been deployed, and
it stores data in local JSON files. The gap between "works in simulation" and "I can invite the
first person" is the "Next" section of the roadmap, and that is your job, in that order.

Start by getting it running: copy .env.example to .env.local, npm install, npm run dev, open
http://127.0.0.1:3000/?nomic and walk through a simulated call. Then run the flow test (the header
of scripts/flow-test.mjs says how) so you know the baseline is green on this machine. If npm install
hangs or Node reports a certificate error, run scripts/setup-ca.sh first.

Three things matter more than speed:

1. Real voice calls bill my personal card through Google Cloud project hearth-500309. Keep
   FAKE_VOICE=1 for all your own work and never hold a real voice conversation yourself. When a
   step needs a real call, set it up, tell me exactly what to do and what to listen for, and wait
   for me. Cheap text-model calls and `npm run handshake` are fine. Don't loosen a spending guard
   or deploy anything without asking me first.

2. This product holds intimate things people said aloud, and a photo they were promised stays
   hidden. The privacy gate in server/intros.mjs and the rule that the browser can only send audio
   and "end" are the parts I can least afford to have broken. Keep `npm run flow` passing and
   extend it when you add a way for one person to see anything about another.

3. Tell me plainly what you tested and what you didn't. Most of the remaining risk is in parts
   that have only ever run in simulation, and I'd rather hear "not tested on a phone" than find
   out from a user.

Some roadmap steps need things only I can provide: my voice on a real call, a database project, a
hosting decision, a payment provider's answer, a lawyer's read. When you reach one, ask me a
specific question, then carry on with whatever doesn't depend on the answer.

Keep docs/ROADMAP.md current as you go: move finished items to "Done" with what was verified, write
down measured numbers (cost per call especially), and record any new deviation from the plan with
its reason, so the next session can take over from you the same way.

Begin with the setup above, tell me what you found, then start on roadmap step 2 (real profile
write-ups and proposals), which needs nothing from me, and tell me what you need to line up
step 1 (the real call) and step 3 (database and host).
```

## If the session is on a new machine

1. `git clone git@github.com:sawrozpdl/worth-the-wait.git && cd worth-the-wait`
2. `cp .env.example .env.local`, then set `VERTEX_PROJECT=hearth-500309`. Leave `FAKE_VOICE=1`.
3. `npm install` (on a network that inspects TLS: `scripts/setup-ca.sh` first).
4. Only for real voice or real model calls: `gcloud auth application-default login` and
   `gcloud auth application-default set-quota-project hearth-500309`, then `npm run handshake`
   should print "OK".
5. `data/` is not in the repository. A new machine starts with no people, which is correct until
   there is a shared database.
