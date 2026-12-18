import { NextResponse } from 'next/server';
import { findByInvite } from '../../../server/store.mjs';

export const dynamic = 'force-dynamic';

// A personal invite link. Opening it signs this browser in as the person the founder invited.
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const user = findByInvite(token);
  const host = req.headers.get('host') || new URL(req.url).host;
  const proto = req.headers.get('x-forwarded-proto') || 'http';
  const res = NextResponse.redirect(`${proto}://${host}/`, 303);
  if (user) {
    res.cookies.set('wtw_uid', user.uid, {
      httpOnly: true, sameSite: 'lax', secure: proto === 'https', path: '/', maxAge: 60 * 60 * 24 * 365,
    });
  }
  res.headers.set('Referrer-Policy', 'no-referrer');
  return res;
}
