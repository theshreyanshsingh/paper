import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

/**
 * In development, `localhost` and `127.0.0.1` are different sites for cookies and OAuth
 * `redirect_uri`. If `.env` AUTH_URL does not match the host in the address bar, the Google
 * callback sets the session cookie on one origin and the user stays on the other — sign-in
 * looks successful but the session is missing.
 */
export function redirectToAuthUrlHostIfDevMismatch(req: NextRequest): NextResponse | null {
  if (process.env.NODE_ENV !== 'development') return null;
  const raw = process.env.AUTH_URL;
  if (!raw) return null;
  let canonical: URL;
  try {
    canonical = new URL(raw);
  } catch {
    return null;
  }
  const { nextUrl } = req;
  if (canonical.host === nextUrl.host) return null;

  const isLoop = (h: string) => h === 'localhost' || h === '127.0.0.1';
  if (!isLoop(canonical.hostname) || !isLoop(nextUrl.hostname)) return null;
  if (canonical.port !== nextUrl.port) return null;

  const target = new URL(nextUrl.pathname + nextUrl.search, canonical.origin);
  return NextResponse.redirect(target, 307);
}
