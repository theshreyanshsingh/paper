'use client';

import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useState } from 'react';
import { mktSerifTitle } from '@/lib/marketing';

const HEARD_ABOUT: { value: string; label: string }[] = [
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'x', label: 'X (Twitter)' },
  { value: 'search', label: 'Search / AI answer' },
  { value: 'friend', label: 'Friend or colleague' },
  { value: 'youtube', label: 'YouTube or podcast' },
  { value: 'other', label: 'Other' },
];

const PRIMARY_USE: { value: string; label: string }[] = [
  { value: 'team_meetings', label: 'Team meetings & standups' },
  { value: 'sales', label: 'Sales or customer calls' },
  { value: 'interviews', label: 'Hiring or interviews' },
  { value: 'personal', label: 'Personal notes & solo calls' },
  { value: 'exec', label: 'Executive or board meetings' },
  { value: 'other', label: 'Other' },
];

const COMPANY_SIZE: { value: string; label: string }[] = [
  { value: 'solo', label: 'Just me' },
  { value: 'lt10', label: '2–10 people' },
  { value: '11-50', label: '11–50 people' },
  { value: '51-200', label: '51–200 people' },
  { value: 'gt200', label: '200+ people' },
];

const steps = 4;

export default function OnboardingPage() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [displayName, setDisplayName] = useState('');
  const [heardAbout, setHeardAbout] = useState('');
  const [primaryUse, setPrimaryUse] = useState('');
  const [companySize, setCompanySize] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const goNext = useCallback(() => {
    if (submitting) return;
    setError(null);
    if (step === 0) {
      if (!displayName.trim()) {
        setError('Please enter your name.');
        return;
      }
    }
    if (step === 1 && !heardAbout) {
      setError('Choose one option.');
      return;
    }
    if (step === 2 && !primaryUse) {
      setError('Choose one option.');
      return;
    }
    if (step === 3 && !companySize) {
      setError('Choose one option.');
      return;
    }
    if (step < steps - 1) {
      setStep((s) => s + 1);
      return;
    }
    void (async () => {
      setSubmitting(true);
      setError(null);
      try {
        const res = await fetch('/api/me/onboarding', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            displayName: displayName.trim(),
            heardAbout,
            primaryUse,
            companySize,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: unknown };
        if (!res.ok) {
          setError(typeof data.error === 'string' ? data.error : 'Something went wrong.');
          return;
        }
        router.replace('/dashboard');
        router.refresh();
      } catch {
        setError('Network error. Try again.');
      } finally {
        setSubmitting(false);
      }
    })();
  }, [submitting, step, displayName, heardAbout, primaryUse, companySize, router]);

  const goBack = useCallback(() => {
    setError(null);
    setStep((s) => Math.max(0, s - 1));
  }, []);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-white px-4 py-10">
      <div className="w-full max-w-md">
        <p className={`text-center text-2xl ${mktSerifTitle}`}>Paper</p>
        <p className="mt-2 text-center text-sm text-neutral-600">A few quick questions — then you are in.</p>

        <div className="mt-8 h-1 w-full overflow-hidden rounded-full bg-neutral-200">
          <div
            className="h-full rounded-full bg-neutral-900 transition-[width] duration-300 ease-out"
            style={{ width: `${((step + 1) / steps) * 100}%` }}
          />
        </div>

        {error ? <p className="mt-4 text-center text-xs text-red-600">{error}</p> : null}

        <AnimatePresence mode="wait">
          <motion.div
            key={step}
            initial={{ opacity: 0, x: 10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -10 }}
            transition={{ duration: 0.2 }}
            className="mt-6"
          >
            {step === 0 ? (
              <section aria-labelledby="onboarding-name-heading">
                <h1 id="onboarding-name-heading" className="text-lg font-medium text-neutral-900">
                  What should we call you?
                </h1>
                <p id="onboarding-name-desc" className="mt-1 text-sm text-neutral-600">
                  We will use this across meetings and invites.
                </p>
                <label htmlFor="onboarding-name" className="sr-only">
                  Your name
                </label>
                <input
                  id="onboarding-name"
                  type="text"
                  autoComplete="name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name"
                  aria-describedby="onboarding-name-desc"
                  className="mt-4 w-full rounded border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-neutral-400 focus:ring-1 focus:ring-neutral-400"
                />
              </section>
            ) : null}

            {step === 1 ? (
              <section>
                <h1 className="text-lg font-medium text-neutral-900">How did you hear about Paper?</h1>
                <p className="mt-1 text-sm text-neutral-600">Pick the closest match.</p>
                <div className="mt-4 space-y-1">
                  {HEARD_ABOUT.map((o) => (
                    <label
                      key={o.value}
                      className="flex cursor-pointer items-center gap-2 rounded border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-800 transition hover:bg-neutral-50 has-[:checked]:border-neutral-900 has-[:checked]:bg-neutral-50"
                    >
                      <input
                        type="radio"
                        name="heard"
                        className="shrink-0 text-neutral-900"
                        checked={heardAbout === o.value}
                        onChange={() => setHeardAbout(o.value)}
                      />
                      <span>{o.label}</span>
                    </label>
                  ))}
                </div>
              </section>
            ) : null}

            {step === 2 ? (
              <section>
                <h1 className="text-lg font-medium text-neutral-900">What will you use Paper for most?</h1>
                <p className="mt-1 text-sm text-neutral-600">We use this to prioritize what we build.</p>
                <div className="mt-4 space-y-1">
                  {PRIMARY_USE.map((o) => (
                    <label
                      key={o.value}
                      className="flex cursor-pointer items-center gap-2 rounded border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-800 transition hover:bg-neutral-50 has-[:checked]:border-neutral-900 has-[:checked]:bg-neutral-50"
                    >
                      <input
                        type="radio"
                        name="use"
                        className="shrink-0 text-neutral-900"
                        checked={primaryUse === o.value}
                        onChange={() => setPrimaryUse(o.value)}
                      />
                      <span>{o.label}</span>
                    </label>
                  ))}
                </div>
              </section>
            ) : null}

            {step === 3 ? (
              <section>
                <h1 className="text-lg font-medium text-neutral-900">How big is your company?</h1>
                <p className="mt-1 text-sm text-neutral-600">Approximate is fine.</p>
                <div className="mt-4 space-y-1">
                  {COMPANY_SIZE.map((o) => (
                    <label
                      key={o.value}
                      className="flex cursor-pointer items-center gap-2 rounded border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-800 transition hover:bg-neutral-50 has-[:checked]:border-neutral-900 has-[:checked]:bg-neutral-50"
                    >
                      <input
                        type="radio"
                        name="size"
                        className="shrink-0 text-neutral-900"
                        checked={companySize === o.value}
                        onChange={() => setCompanySize(o.value)}
                      />
                      <span>{o.label}</span>
                    </label>
                  ))}
                </div>
              </section>
            ) : null}
          </motion.div>
        </AnimatePresence>

        <div className="mt-8 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={goBack}
            disabled={step === 0 || submitting}
            className="rounded border border-transparent px-2 py-1 text-sm text-neutral-600 transition hover:border-neutral-200 hover:bg-neutral-50 hover:text-neutral-900 disabled:pointer-events-none disabled:opacity-0"
          >
            <span>Back</span>
          </button>
          <button
            type="button"
            onClick={goNext}
            disabled={submitting}
            aria-busy={submitting}
            className="inline-flex min-w-[8rem] items-center justify-center gap-2 rounded border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-neutral-800 disabled:opacity-60"
          >
            {submitting && step === steps - 1 ? (
              <span
                className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white border-t-transparent"
                aria-hidden
              />
            ) : null}
            <span>{step === steps - 1 ? (submitting ? 'Saving…' : 'Continue') : 'Continue'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
