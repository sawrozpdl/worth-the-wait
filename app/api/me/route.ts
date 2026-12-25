import { cookies, headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { cfg } from '../../../server/config.mjs';
import { getUser, deleteUser, validUid, userExists, hasPhoto, exclusive, blockedReason, callSeconds } from '../../../server/store.mjs';
import { regionClosed } from '../../../server/region.mjs';
import { dropReportsBy } from '../../../server/reports.mjs';
import { retryIfDue } from '../../../server/writeup.mjs';
import { currentIntro, viewFor, withdraw, debriefDue, isBusy } from '../../../server/intros.mjs';

export const dynamic = 'force-dynamic';

// A person is an id in a cookie: issued here to anyone while testing locally, or only through an
// invite link when INVITE_ONLY=1. Proper sign-in replaces this before a public launch.
async function identify() {
  const c = cfg();
  const jar = await cookies();
  let uid = jar.get('wtw_uid')?.value || '';
  if (c.inviteOnly) return (await userExists(uid)) ? uid : null;
  if (!validUid(uid)) {
    uid = crypto.randomUUID();
    const secure = (await headers()).get('x-forwarded-proto') === 'https';
    jar.set('wtw_uid', uid, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 60 * 60 * 24 * 365 });
  }
  return uid;
}

export async function GET() {
  const c = cfg();
  const head = await headers();
  const known = (await cookies()).get('wtw_uid')?.value || '';
  if (!(validUid(known) && (await getUser(known)).consentAt) && regionClosed((name: string) => head.get(name))) {
    return NextResponse.json({ invited: false, closedRegion: true, simulated: c.fake });
  }
  const uid = await identify();
  if (!uid) return NextResponse.json({ invited: false, simulated: c.fake });
  await retryIfDue(uid);
  const user = await getUser(uid);
  const last = user.sessions[user.sessions.length - 1];
  const blocked = await blockedReason(user);
  const photo = hasPhoto(user);
  const intro = await currentIntro(uid);
  return NextResponse.json({
    invited: true,
    simulated: c.fake,
    hasConsent: !!user.consentAt,
    calls: user.sessions.length,
    strength: user.strength,
    ready: user.ready && photo,
    needsPhoto: user.ready && !photo,
    photo,
    photoLocked: photo && (await isBusy(uid)),
    friendMode: !!user.profile?.flags?.friend_mode,
    missing: user.missing,
    recap: user.profile?.recap || [],
    processing: user.sessions.some((s: { status: string }) => s.status === 'processing'),
    lastFailed: last?.status === 'failed',
    lastRefused: last?.status === 'refused',
    canCall: !blocked,
    blockedReason: blocked,
    maxCallSeconds: callSeconds(user),
    intro: intro ? await viewFor(intro, uid) : null,
    debriefDue: !!(await debriefDue(uid)),
  });
}

export async function DELETE() {
  const jar = await cookies();
  const uid = jar.get('wtw_uid')?.value || '';
  if (validUid(uid)) await exclusive(async () => { await withdraw(uid); await dropReportsBy(uid); await deleteUser(uid); });
  jar.delete('wtw_uid');
  return NextResponse.json({ deleted: true });
}
