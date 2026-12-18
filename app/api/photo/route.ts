import { cookies } from 'next/headers';
import fs from 'node:fs';
import { cfg } from '../../../server/config.mjs';
import { getUser, saveUser, validUid, userExists, hasPhoto, photoPath, savePhoto } from '../../../server/store.mjs';
import { getIntro, maysee, otherOf } from '../../../server/intros.mjs';

export const dynamic = 'force-dynamic';
const MAX = 2 * 1024 * 1024;

async function me() {
  const uid = (await cookies()).get('wtw_uid')?.value || '';
  if (!validUid(uid) || (cfg().inviteOnly && !userExists(uid))) return null;
  return uid;
}
const no = (status: number) => new Response(null, { status });

// Your own photo, or with ?intro=<id> the other person's, and only once both of you chose to reveal.
export async function GET(req: Request) {
  const uid = await me();
  if (!uid) return no(401);
  let whose = uid;
  const introId = new URL(req.url).searchParams.get('intro');
  if (introId) {
    const intro = getIntro(introId);
    if (!intro || !maysee(intro, uid)) return no(404);
    whose = otherOf(intro, uid);
  }
  if (!hasPhoto(whose)) return no(404);
  return new Response(new Uint8Array(fs.readFileSync(photoPath(whose)!)), {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

export async function POST(req: Request) {
  const uid = await me();
  if (!uid) return no(401);
  if (Number(req.headers.get('content-length') || 0) > MAX) return no(413);
  const buf = Buffer.from(await req.arrayBuffer());
  const jpeg = buf.length > 1000 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (!jpeg || buf.length > MAX) return no(buf.length > MAX ? 413 : 415);
  savePhoto(uid, buf);
  const user = getUser(uid);
  user.photoAt = new Date().toISOString();
  saveUser(user);
  return Response.json({ saved: true });
}
