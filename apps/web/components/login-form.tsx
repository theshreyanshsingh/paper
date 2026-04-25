'use client';

import { useEffect, useState } from 'react';
import { signIn } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { mktButton, mktSerifTitle } from '@/lib/marketing';

const STORAGE_KEY = 'paper_last_auth_method';

const controlClass =
  'rounded-md border border-neutral-300 bg-white px-2 py-1 font-sans text-sm text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-neutral-400 focus:ring-1 focus:ring-neutral-400';

const inputClass = 'w-full ' + controlClass;

const oauthBtnClass =
  `${mktButton} relative w-full shadow-sm disabled:cursor-not-allowed disabled:opacity-60`;

const primaryBtnClass =
  'inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-neutral-900 px-2 py-1 font-sans text-sm font-medium text-white shadow-sm transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50';

function GoogleGlyph() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function GitHubGlyph() {
  return (
    <svg className="h-4 w-4 shrink-0 text-neutral-900" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
    </svg>
  );
}

function ContinueChevron() {
  return (
    <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
    </svg>
  );
}

function Spinner({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent ${className}`.trim()}
      aria-hidden
    />
  );
}

function LastUsedBadge() {
  return (
    <span className="pointer-events-none absolute right-3 top-0 z-10 -translate-y-[42%] rounded-xl border border-neutral-300 bg-white px-2 py-0.5 font-sans text-[11px] font-medium tracking-tight text-neutral-500 shadow-sm">
      Last used
    </span>
  );
}

type Props = {
  callbackUrl: string;
  googleAuthAvailable: boolean;
  githubAuthAvailable: boolean;
};

type AccountView = 'create' | 'signin';
type LastMethod = 'email' | 'google' | 'github';
type PendingAction = 'email-send' | 'email-verify' | 'google' | 'github' | null;

export function LoginForm({ callbackUrl, googleAuthAvailable, githubAuthAvailable }: Props) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [phase, setPhase] = useState<'email' | 'code'>('email');
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [accountView, setAccountView] = useState<AccountView>('create');
  const [lastUsed, setLastUsed] = useState<LastMethod | null>(null);

  useEffect(() => {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      if (v === 'email' || v === 'google' || v === 'github') setLastUsed(v);
    } catch {
      // ignore
    }
  }, []);

  const hasOAuth = googleAuthAvailable || githubAuthAvailable;
  const showOAuthBlock = hasOAuth && phase === 'email';
  const showLastUsedOnEmail = lastUsed === 'email' && phase === 'email';
  const showLastUsedOnGoogle = lastUsed === 'google' && phase === 'email' && googleAuthAvailable;
  const showLastUsedOnGitHub = lastUsed === 'github' && phase === 'email' && githubAuthAvailable;
  const isLoading = pendingAction !== null;

  function persistLast(method: LastMethod) {
    try {
      localStorage.setItem(STORAGE_KEY, method);
      setLastUsed(method);
    } catch {
      // ignore
    }
  }

  function onGoogle() {
    if (isLoading) return;
    setError(null);
    setPendingAction('google');
    persistLast('google');
    void signIn('google', { callbackUrl }).catch(() => {
      setPendingAction(null);
      setError('Could not start Google sign-in');
    });
  }

  function onGitHub() {
    if (isLoading) return;
    setError(null);
    setPendingAction('github');
    persistLast('github');
    void signIn('github', { callbackUrl }).catch(() => {
      setPendingAction(null);
      setError('Could not start GitHub sign-in');
    });
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isLoading) return;
    setError(null);
    if (phase === 'email') {
      setPendingAction('email-send');
      try {
        const res = await fetch('/api/auth/otp/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string; retryAfterMs?: number };
        if (!res.ok) {
          if (res.status === 429 && data.retryAfterMs) {
            const m = Math.ceil(data.retryAfterMs / 60000);
            setError(`Too many attempts. Try again in about ${m} minute(s).`);
          } else {
            setError(data.error ?? 'Could not send code');
          }
          return;
        }
        persistLast('email');
        setPhase('code');
      } catch {
        setError('Network error');
      } finally {
        setPendingAction(null);
      }
      return;
    }
    setPendingAction('email-verify');
    try {
      const r = await signIn('email-otp', {
        email,
        code: code.replace(/\s/g, ''),
        redirect: false,
        callbackUrl,
      });
      if (r?.error) {
        setError('Invalid or expired code');
        return;
      }
      persistLast('email');
      router.push(callbackUrl);
      router.refresh();
    } catch {
      setError('Network error');
    } finally {
      setPendingAction(null);
    }
  }

  const heading = accountView === 'create' ? 'Create your account' : 'Welcome back!';
  const subheading =
    accountView === 'create'
      ? 'Welcome! Please fill in the details to get started.'
      : 'Welcome! Please sign in to continue.';

  return (
    <div className="w-full max-w-[400px] text-center">
      <div className="overflow-hidden rounded-md border border-neutral-200 bg-white shadow-sm">
        <div className="px-8 pb-1 pt-10 sm:px-9">
          <p className={`${mktSerifTitle} mb-4 text-2xl`}>Paper</p>
          <h1 className="[font-family:var(--font-sans)] text-3xl font-bold leading-tight text-neutral-900">
            {heading}
          </h1>
          <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{subheading}</p>
        </div>

        <form onSubmit={onSubmit} className="space-y-4 px-8 pb-2 pt-6 text-left sm:px-9">
          <div>
            <div className="mb-1.5 flex min-h-[1.5rem] items-center justify-between gap-2">
              <label
                htmlFor="email"
                className="font-sans text-sm font-semibold text-neutral-900"
              >
                Email address
              </label>
              {showLastUsedOnEmail ? (
                <span
                  className="shrink-0 rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1 font-sans text-xs font-medium text-neutral-500"
                  title="You last used email sign-in on this device"
                >
                  Last used
                </span>
              ) : null}
            </div>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              disabled={isLoading}
              readOnly={phase === 'code'}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={
                inputClass + (phase === 'code' || isLoading ? ' cursor-not-allowed text-neutral-600' : '')
              }
              placeholder="Enter your email address"
            />
          </div>

          {phase === 'code' ? (
            <div>
              <label
                htmlFor="code"
                className="mb-1.5 block font-sans text-sm font-semibold text-neutral-900"
              >
                One-time code
              </label>
              <input
                id="code"
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                required
                disabled={isLoading}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                className={inputClass}
                placeholder="Enter the 6-digit code"
              />
              {process.env.NODE_ENV === 'development' ? (
                <p className="mt-2 text-xs text-neutral-500">
                  If email delivery is not set up locally, the sign-in code is printed in the backend terminal.
                </p>
              ) : null}
            </div>
          ) : null}

          {error ? <p className="font-sans text-sm text-red-600">{error}</p> : null}

          <div className="pt-1">
            <button
              type="submit"
              disabled={isLoading || (phase === 'code' && code.replace(/\s/g, '').length < 6)}
              className={primaryBtnClass}
              aria-busy={isLoading}
            >
              {pendingAction === 'email-send' || pendingAction === 'email-verify' ? (
                <Spinner className="text-white" />
              ) : null}
              Continue
              {pendingAction === null ? <ContinueChevron /> : null}
            </button>
          </div>

          {phase === 'code' ? (
            <button
              type="button"
              className="w-full rounded-md px-2 py-1 text-center font-sans text-sm text-neutral-500 underline-offset-2 hover:bg-neutral-50 hover:text-neutral-800 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
              disabled={isLoading}
              onClick={() => {
                setPhase('email');
                setCode('');
                setError(null);
              }}
            >
              Use a different email
            </button>
          ) : null}
        </form>

        {showOAuthBlock ? (
          <div className="px-8 pb-2 sm:px-9">
            <div className="relative my-6">
              <div className="absolute inset-0 flex items-center" aria-hidden>
                <span className="w-full border-t border-neutral-200" />
              </div>
              <div className="relative flex justify-center">
                <span className="bg-white px-2 font-sans text-sm lowercase text-neutral-400">or</span>
              </div>
            </div>

            <div className="space-y-3 pb-8">
              {googleAuthAvailable ? (
                <div>
                  <div className="relative">
                    {showLastUsedOnGoogle ? (
                      <LastUsedBadge />
                    ) : null}
                    <button
                      type="button"
                      className={oauthBtnClass}
                      onClick={onGoogle}
                      disabled={isLoading}
                      aria-busy={pendingAction === 'google'}
                    >
                      {pendingAction === 'google' ? <Spinner className="text-neutral-500" /> : <GoogleGlyph />}
                      Continue with Google
                    </button>
                  </div>
                </div>
              ) : null}
              {githubAuthAvailable ? (
                <div>
                  <div className="relative">
                    {showLastUsedOnGitHub ? (
                      <LastUsedBadge />
                    ) : null}
                    <button
                      type="button"
                      className={oauthBtnClass}
                      onClick={onGitHub}
                      disabled={isLoading}
                      aria-busy={pendingAction === 'github'}
                    >
                      {pendingAction === 'github' ? <Spinner className="text-neutral-500" /> : <GitHubGlyph />}
                      Continue with GitHub
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="h-2 pb-4" />
        )}

        <div className="border-t border-neutral-200 bg-neutral-50 px-6 py-5">
          {accountView === 'create' ? (
            <p className="text-center font-sans text-sm text-neutral-600">
              Already have an account?{' '}
              <button
                type="button"
                onClick={() => {
                  setAccountView('signin');
                  setError(null);
                }}
                className="font-medium text-neutral-900 underline decoration-neutral-300 underline-offset-2 hover:decoration-neutral-600"
              >
                Sign in
              </button>
            </p>
          ) : (
            <p className="text-center font-sans text-sm text-neutral-600">
              Don&apos;t have an account?{' '}
              <button
                type="button"
                onClick={() => {
                  setAccountView('create');
                  setError(null);
                }}
                className="font-medium text-neutral-900 underline decoration-neutral-300 underline-offset-2 hover:decoration-neutral-600"
              >
                Create an account
              </button>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
