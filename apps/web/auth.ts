import NextAuth from 'next-auth';
import type { NextAuthConfig } from 'next-auth';
import GitHub from 'next-auth/providers/github';
import Google from 'next-auth/providers/google';
import Credentials from 'next-auth/providers/credentials';

const providers: NextAuthConfig['providers'] = [
  ...(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET
    ? [
        Google({
          clientId: process.env.AUTH_GOOGLE_ID,
          clientSecret: process.env.AUTH_GOOGLE_SECRET,
        }),
      ]
    : []),
  ...(process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET
    ? [
        GitHub({
          clientId: process.env.AUTH_GITHUB_ID,
          clientSecret: process.env.AUTH_GITHUB_SECRET,
        }),
      ]
    : []),
  Credentials({
    id: 'email-otp',
    name: 'Email',
    credentials: {
      email: { label: 'Email', type: 'email' },
      code: { label: 'Code', type: 'text' },
    },
    async authorize(credentials) {
      const email = typeof credentials?.email === 'string' ? credentials.email : '';
      const codeRaw = typeof credentials?.code === 'string' ? credentials.code : '';
      const code = codeRaw.replace(/\s/g, '');
      if (!email || code.length !== 6) return null;
      const { verifyOtpAndResolveUser } = await import('@/lib/auth-otp');
      const user = await verifyOtpAndResolveUser(email, code);
      if (!user) return null;
      try {
        const { sendPostSignInEmail } = await import('@/lib/send-auth-email');
        await sendPostSignInEmail({
          to: user.email,
          name: user.name ?? null,
          provider: 'email',
          created: user.created,
        });
      } catch (error) {
        console.error('[auth] post-sign-in email failed', error);
      }
      return { id: user.id, email: user.email, name: user.name ?? undefined };
    },
  }),
];

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: process.env.AUTH_SECRET,
  trustHost: true,
  session: { strategy: 'jwt', maxAge: 30 * 24 * 60 * 60 },
  pages: { signIn: '/login' },
  providers,
  callbacks: {
    async jwt({ token, user, account }) {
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
        try {
          const { sendPostSignInEmail } = await import('@/lib/send-auth-email');
          await sendPostSignInEmail({
            to: u.email,
            name: u.name ?? null,
            provider: account.provider,
            created: u.created,
          });
        } catch (error) {
          console.error('[auth] post-sign-in email failed', error);
        }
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
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = (token.sub as string) ?? '';
        if (token.email) session.user.email = token.email as string;
        if (token.name) session.user.name = token.name as string;
        if (token.picture) session.user.image = token.picture as string;
      }
      return session;
    },
  },
});
