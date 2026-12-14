import type { Account, NextAuthConfig, User } from 'next-auth';
import type { JWT } from 'next-auth/jwt';
import GitHub from 'next-auth/providers/github';
import Google from 'next-auth/providers/google';

/** OAuth only — used by the Edge `auth` wrapper (middleware). No Credentials / `crypto` / `pg`. */
export function getOAuthProviders(): NextAuthConfig['providers'] {
  return [
    ...(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET
      ? [Google({ clientId: process.env.AUTH_GOOGLE_ID, clientSecret: process.env.AUTH_GOOGLE_SECRET })]
      : []),
    ...(process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET
      ? [GitHub({ clientId: process.env.AUTH_GITHUB_ID, clientSecret: process.env.AUTH_GITHUB_SECRET })]
      : []),
  ];
}

export const authCore: Pick<NextAuthConfig, 'secret' | 'trustHost' | 'session' | 'pages'> = {
  secret: process.env.AUTH_SECRET,
  trustHost: true,
  session: { strategy: 'jwt', maxAge: 30 * 24 * 60 * 60 },
  pages: { signIn: '/login' },
};

/** Map JWT claims to session. No database (Edge must not load `pg`). */
function edgeSession({ session, token }: { session: import('next-auth').Session; token: JWT }) {
  if (session.user) {
    session.user.id = (token.sub as string) ?? '';
    if (token.email) session.user.email = token.email as string;
    if (token.name) session.user.name = token.name as string;
    if (token.picture) session.user.image = token.picture as string;
  }
  return session;
}

/**
 * Config for `NextAuth` used only in middleware (Edge). No Credentials provider, no Node-only
 * callback bodies — avoids bundling `auth-otp` / `pg` / Node `crypto` into the Edge bundle.
 */
export function getEdgeAuthConfig(): NextAuthConfig {
  return {
    ...authCore,
    providers: getOAuthProviders(),
    callbacks: {
      session: edgeSession,
    },
  };
}

export async function jwtForNode({ token, user, account }: { token: JWT; user?: User; account: Account | null }) {
  if (
    (account?.provider === 'google' || account?.provider === 'github') &&
    user?.email
  ) {
    const { ensureOAuthUser } = await import('@/lib/auth-users');
    const u = await ensureOAuthUser({
      email: user.email,
      name: user.name,
      image: user.image,
    });
    // Fire and forget: a slow or failing mail Worker must not block sign-in.
    const provider = account.provider;
    void import('@/lib/send-auth-email')
      .then(({ sendPostSignInEmail }) =>
        sendPostSignInEmail({
          to: u.email,
          name: u.name ?? null,
          provider,
          created: u.created,
        }),
      )
      .catch((error) => {
        console.error('[auth] post-sign-in email failed', error);
      });
    token.sub = u.id;
    token.email = u.email;
    token.name = u.name ?? undefined;
    token.picture = u.image ?? undefined;
    return token;
  }
  if (user?.id) {
    token.sub = user.id;
    if (user.email) token.email = user.email;
    if (user.name) token.name = user.name;
    if (user.image) token.picture = user.image;
  }
  return token;
}

export async function sessionForNode({ session, token }: { session: import('next-auth').Session; token: JWT }) {
  if (session.user) {
    session.user.id = (token.sub as string) ?? '';
    if (token.email) session.user.email = token.email as string;
    if (token.name) session.user.name = token.name as string;
    if (token.picture) session.user.image = token.picture as string;
    const id = session.user.id;
    if (id) {
      try {
        const { getWebUserNameForSession } = await import('@/lib/web-user-onboarding');
        const nameFromDb = await getWebUserNameForSession(id);
        if (nameFromDb && nameFromDb.trim()) {
          session.user.name = nameFromDb;
        }
      } catch (e) {
        console.error('[auth] getWebUserNameForSession failed', e);
      }
    }
  }
  return session;
}

export function getNodeAuthCallbacks(): NonNullable<NextAuthConfig['callbacks']> {
  return { jwt: jwtForNode, session: sessionForNode };
}
