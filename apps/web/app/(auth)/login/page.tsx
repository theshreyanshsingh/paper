import { auth } from '@/auth';
import { LoginRedirect } from '@/components/login-redirect';
import { LoginForm } from '@/components/login-form';
import { PaperFrame } from '@/components/paper-frame';
import { safeCallbackUrl } from '@/lib/safe-callback-url';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; next?: string }>;
}) {
  const sp = await searchParams;
  // `next` is accepted as an alias (marketing links use `/login?next=/billing`).
  const callbackUrl = safeCallbackUrl(sp.callbackUrl ?? sp.next, '/dashboard');
  const session = await auth();
  if (session?.user?.id) {
    return <LoginRedirect callbackUrl={callbackUrl} />;
  }
  const googleAuthAvailable = Boolean(
    process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET,
  );
  const githubAuthAvailable = Boolean(
    process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET,
  );
  return (
    <PaperFrame>
      <LoginForm
        callbackUrl={callbackUrl}
        googleAuthAvailable={googleAuthAvailable}
        githubAuthAvailable={githubAuthAvailable}
      />
    </PaperFrame>
  );
}
