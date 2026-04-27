import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth/edge';
import { redirectToAuthUrlHostIfDevMismatch } from '@/lib/dev-auth-host';
import { safeCallbackUrl } from '@/lib/safe-callback-url';

function isProtectedPage(pathname: string): boolean {
  return pathname === '/dashboard' || pathname === '/extension/connect' || pathname.startsWith('/w/');
}

function isProtectedApi(pathname: string): boolean {
  return pathname === '/api/extension/token' || pathname.startsWith('/api/recordings/');
}

export default auth((req) => {
  const { nextUrl } = req;
  const pathname = nextUrl.pathname;
  const isLoggedIn = Boolean(req.auth?.user?.id);

  if (!isLoggedIn && isProtectedApi(pathname)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!isLoggedIn && isProtectedPage(pathname)) {
    const loginUrl = new URL('/login', nextUrl);
    loginUrl.searchParams.set('callbackUrl', safeCallbackUrl(`${pathname}${nextUrl.search}`, '/dashboard'));
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
});

export const config = {
  matcher: [
    '/',
    '/login',
    '/pricing',
    '/onboarding',
    '/onboarding/:path*',
    '/api/auth/:path*',
    '/dashboard',
    '/dashboard/:path*',
    '/extension/connect',
    '/w/:path*',
    '/api/extension/token',
    '/api/recordings/:path*',
  ],
};
