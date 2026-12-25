import { NextResponse } from 'next/server';
import { findByInvite } from '../../../server/store.mjs';
import { regionClosed } from '../../../server/region.mjs';
import { inApp } from '../../../lib/webview';

export const dynamic = 'force-dynamic';

// A personal invite link. Opening it signs this browser in as the person the founder invited.
// Inside another app's browser the token is handed back in the address instead, so that "open in
// browser" carries it across; ?here=1 means they chose to stay.
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const user = await findByInvite(token);
  const host = req.headers.get('host') || new URL(req.url).host;
  const proto = req.headers.get('x-forwarded-proto') || 'http';
  const stay = new URL(req.url).searchParams.get('here') === '1';
  const elsewhere = !!user && !stay && inApp(req.headers.get('user-agent') || '');
  const path = elsewhere ? `/?i=${token}` : stay ? '/?here=1' : '/';
  const res = NextResponse.redirect(`${proto}://${host}${path}`, 303);
  const closed = !user?.consentAt && regionClosed((name: string) => req.headers.get(name));
  if (user && !elsewhere && !closed) {
    res.cookies.set('wtw_uid', user.uid, {
      httpOnly: true, sameSite: 'lax', secure: proto === 'https', path: '/', maxAge: 60 * 60 * 24 * 365,
    });
  }
  res.headers.set('Referrer-Policy', 'no-referrer');
  return res;
}
