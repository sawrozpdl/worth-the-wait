// The five numbers that decide whether the test goes on. The limits come from docs/PLAN.md.
import { phaseFor } from './intros.mjs';
import { kinds } from './matchmaker.mjs';

const FINISHED_SECONDS = 300; // a first call counts as finished at five minutes, or if it ran to the limit
const CALL_OVER = 15 * 60 * 1000;

export function stats(users, intros, now = Date.now()) {
  const firsts = users.map((u) => u.sessions[0]).filter(Boolean);
  const genders = users.map((u) => kinds(u.profile?.basics?.gender?.value)).filter(Boolean);
  const sent = intros.filter((i) => i.pitchedAt);
  const bothYes = (i) => i.answers[i.a] === 'yes' && i.answers[i.b] === 'yes';
  // still open: neither side has said no, and there is time left
  const open = (i) => i.status === 'pitched' && [i.a, i.b].some((u) => ['pitch', 'waiting'].includes(phaseFor(i, u, now)))
    && ![i.a, i.b].some((u) => i.answers[u] === 'no');
  const answered = sent.filter((i) => bothYes(i) || i.answers[i.a] === 'no' || i.answers[i.b] === 'no' || (i.status === 'pitched' && !open(i)));
  const yes = sent.filter(bothYes);
  const paid = yes.filter((i) => i.bothPaid || (i.paid[i.a] && i.paid[i.b]));
  const over = (i) => !!i.call && now > new Date(i.call.at).getTime() + CALL_OVER;
  const settled = paid.filter((i) => i.status === 'cancelled' || over(i));
  const row = (what, part, whole, least) => ({
    what, part, whole, least, share: whole ? Math.round((part / whole) * 100) : null, below: whole ? part / whole < least / 100 : null,
  });
  return [
    row('finish their first call', firsts.filter((s) => s.endReason === 'time' || s.seconds >= FINISHED_SECONDS).length, firsts.length, 50),
    row('are women', genders.filter((g) => g.includes('woman')).length, genders.length, 30),
    row('pitches where both said yes', yes.length, answered.length, 20),
    row('of those, both paid', paid.length, yes.length, 50),
    row('paid calls that happened', settled.filter((i) => i.status !== 'cancelled').length, settled.length, 50),
  ];
}
