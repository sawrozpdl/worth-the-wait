import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { validUid, userExists } from '../../../server/store.mjs';
import { currentIntro } from '../../../server/intros.mjs';
import { report } from '../../../server/reports.mjs';

export const dynamic = 'force-dynamic';

// Something went wrong and the person wants the founder to know. The server decides which introduction it is about.
export async function POST(req: Request) {
  const uid = (await cookies()).get('wtw_uid')?.value || '';
  if (!validUid(uid) || !(await userExists(uid))) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const ok = await report(uid, body?.text, await currentIntro(uid));
  return NextResponse.json({ ok }, { status: ok ? 200 : 400 });
}
