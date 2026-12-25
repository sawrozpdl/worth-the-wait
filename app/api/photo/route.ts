import { cookies } from 'next/headers';
import { cfg } from '../../../server/config.mjs';
import { getUser, validUid, userExists, hasPhoto, readPhoto, savePhoto, photoChecked, exclusive } from '../../../server/store.mjs';
import { getIntro, maysee, otherOf, isBusy } from '../../../server/intros.mjs';

export const dynamic = 'force-dynamic';
const MAX = 2 * 1024 * 1024;

async function me() {
  const uid = (await cookies()).get('wtw_uid')?.value || '';
  if (!validUid(uid) || (cfg().inviteOnly && !(await userExists(uid)))) return null;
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
    const intro = await getIntro(introId);
    if (!intro || !maysee(intro, uid)) return no(404);
    whose = otherOf(intro, uid);
    if (!photoChecked(await getUser(whose))) return no(404);
  }
  const jpeg = await readPhoto(whose);
  if (!jpeg) return no(404);
  return new Response(new Uint8Array(jpeg), {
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
  const refused = await exclusive(async () => {
    const user = await getUser(uid);
    if (!user.consentAt) return 403; // nothing is stored about anyone who has not agreed
    if (hasPhoto(user) && (await isBusy(uid))) return 409; // the founder approved the introduction with the photo that is there
    await savePhoto(uid, buf);
    return 0;
  });
  return refused ? no(refused) : Response.json({ saved: true });
}
