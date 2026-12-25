import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { validUid, userExists } from '../../../server/store.mjs';
import { answer, reveal, acknowledge } from '../../../server/intros.mjs';

export const dynamic = 'force-dynamic';

// The three things a person can do to an introduction: answer the pitch, answer the reveal, dismiss it.
export async function POST(req: Request) {
  const uid = (await cookies()).get('wtw_uid')?.value || '';
  if (!validUid(uid) || !(await userExists(uid))) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const yesNo = body?.value === 'yes' || body?.value === 'no';
  let ok = false;
  if (body?.action === 'answer' && yesNo) ok = await answer(body.id, uid, body.value);
  else if (body?.action === 'reveal' && yesNo) ok = await reveal(body.id, uid, body.value);
  else if (body?.action === 'done') ok = await acknowledge(body.id, uid);
  return NextResponse.json({ ok }, { status: ok ? 200 : 409 });
}
