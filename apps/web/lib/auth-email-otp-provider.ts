import Credentials from 'next-auth/providers/credentials';

/**
 * Email OTP — uses Node `crypto` via @/lib/auth-otp. Import only from the **Node** NextAuth
 * instance (auth.ts + API route), not from Edge (middleware) bundles.
 */
export const emailOtpProvider = Credentials({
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
    // Fire and forget: a slow or failing mail Worker must not block sign-in.
    void import('@/lib/send-auth-email')
      .then(({ sendPostSignInEmail }) =>
        sendPostSignInEmail({
          to: user.email,
          name: user.name ?? null,
          provider: 'email',
          created: user.created,
        }),
      )
      .catch((error) => {
        console.error('[auth] post-sign-in email failed', error);
      });
    return { id: user.id, email: user.email, name: user.name ?? undefined };
  },
});
