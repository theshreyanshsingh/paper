import NextAuth from 'next-auth';
import type { NextAuthConfig } from 'next-auth';
import { authCore, getNodeAuthCallbacks, getOAuthProviders } from '@/auth.config';
import { emailOtpProvider } from '@/lib/auth-email-otp-provider';

const nodeProviders: NextAuthConfig['providers'] = [...getOAuthProviders(), emailOtpProvider];

/**
 * Full NextAuth for API route, `signIn` / `signOut`, and server `auth()` (Node runtime only).
 * Middleware must use `auth` from `@/lib/auth/edge` so the Edge bundle never loads email OTP / `pg`.
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authCore,
  providers: nodeProviders,
  callbacks: getNodeAuthCallbacks(),
});
