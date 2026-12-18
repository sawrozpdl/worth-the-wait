import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { validUid, userExists } from '../../../server/store.mjs';
import { getIntro, answer, reveal, acknowledge } from '../../../server/intros.mjs';

export const dynamic = 'force-dynamic';

// The three things a person can do to an introduction: answer the pitch, answer the reveal, dismiss it.
export async function POST(req: Request) {
  const uid = (await cookies()).get('wtw_uid')?.value || '';
  if (!validUid(uid) || !userExists(uid)) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const intro = getIntro(body.id);
  const yesNo = body.value === 'yes' || body.value === 'no';
  let ok = false;
  if (intro && body.action === 'answer' && yesNo) ok = answer(intro, uid, body.value);
  else if (intro && body.action === 'reveal' && yesNo) ok = reveal(intro, uid, body.value);
  else if (intro && body.action === 'done') ok = acknowledge(intro, uid);
  return NextResponse.json({ ok }, { status: ok ? 200 : 409 });
}
