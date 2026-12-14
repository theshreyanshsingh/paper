'use client';

import {
  PAPER_CLOUD_PLAN,
  isBillingEntitledStatus,
  isBillingManagedStatus,
  type BillingInterval,
} from '@paper/shared';
import type { WorkspaceBillingView } from '@/lib/billing/view';
import { useCallback, useEffect, useRef, useState } from 'react';

const sectionTitleClass =
  'text-base font-semibold leading-tight tracking-tight text-neutral-900 sm:text-lg';
const primaryBtnClass =
  'inline-flex items-center justify-center rounded-md bg-neutral-900 px-2 py-1 text-xs font-semibold text-white transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryBtnClass =
  'inline-flex items-center justify-center rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-800 transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50';

// UTC so the server render and the browser agree on the date.
const dateFormat = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

function formatDate(unixSec: number): string {
  return dateFormat.format(new Date(unixSec * 1000));
}

function statusBadge(status: string | null): { label: string; className: string } {
  switch (status) {
    case 'active':
      return { label: 'ACTIVE', className: 'bg-emerald-100 text-emerald-800' };
    case 'trialing':
      return { label: 'TRIAL', className: 'bg-sky-100 text-sky-800' };
    case 'past_due':
      return { label: 'PAST DUE', className: 'bg-amber-100 text-amber-800' };
    case 'unpaid':
      return { label: 'UNPAID', className: 'bg-red-100 text-red-700' };
    case 'incomplete':
      return { label: 'PAYMENT PENDING', className: 'bg-amber-100 text-amber-800' };
    case 'paused':
      return { label: 'PAUSED', className: 'bg-neutral-100 text-neutral-600' };
    case 'canceled':
    case 'incomplete_expired':
      return { label: 'ENDED', className: 'bg-neutral-100 text-neutral-600' };
    default:
      return { label: 'NOT SUBSCRIBED', className: 'bg-neutral-100 text-neutral-600' };
  }
}

function statusDetail(b: WorkspaceBillingView): string | null {
  const end = b.currentPeriodEnd != null ? formatDate(b.currentPeriodEnd) : null;
  switch (b.status) {
    case 'active':
    case 'trialing':
      if (b.cancelAtPeriodEnd) {
        return end
          ? `Cancels on ${end}. It won't renew.`
          : 'Cancels at the end of this billing period.';
      }
      if (!end) return null;
      return b.status === 'trialing' ? `Trial ends on ${end}.` : `Renews on ${end}.`;
    case 'past_due':
      return 'The last payment failed. Update the card in Manage billing to keep recording.';
    case 'unpaid':
      return 'Payments failed and the subscription is unpaid. Update the card in Manage billing.';
    case 'incomplete':
      return "The first payment hasn't completed yet. Finish it from Stripe's email, or subscribe again.";
    case 'paused':
      return 'The subscription is paused.';
    case 'canceled':
    case 'incomplete_expired':
      return 'The subscription has ended. Subscribe again any time.';
    default:
      return null;
  }
}

function planLabel(b: WorkspaceBillingView): string {
  if (b.interval) {
    const cadence = b.interval === 'month' ? 'Monthly' : 'Yearly';
    return `${PAPER_CLOUD_PLAN.name} · ${cadence} (${PAPER_CLOUD_PLAN[b.interval].label})`;
  }
  return isBillingManagedStatus(b.status) ? PAPER_CLOUD_PLAN.name : 'No subscription';
}

type Busy = BillingInterval | 'portal' | null;
type Notice = { kind: 'info' | 'error'; text: string } | null;

/** Settings → Billing: Paper Cloud status, and Subscribe / Manage billing for the workspace owner. */
export function WorkspaceBillingPanel(props: {
  workspaceId: string;
  initialBilling: WorkspaceBillingView | null;
  /** Which intervals have a Stripe price configured. */
  plans: Record<BillingInterval, boolean>;
  /** The plan picked on the pricing page (`?plan=`); its button is shown first and highlighted. */
  preferredPlan?: BillingInterval;
}) {
  const { workspaceId, plans } = props;
  const firstPlan: BillingInterval = props.preferredPlan ?? 'month';
  const planOrder: BillingInterval[] = firstPlan === 'year' ? ['year', 'month'] : ['month', 'year'];
  const [billing, setBilling] = useState(props.initialBilling);
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const checkoutReturnHandled = useRef(false);

  useEffect(() => {
    setBilling(props.initialBilling);
  }, [props.initialBilling]);

  // Back/forward from Stripe restores this page from the bfcache with a button still "opening".
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(null);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  // Return from Checkout (`?checkout=success&session_id=…` or `?checkout=canceled`).
  useEffect(() => {
    if (checkoutReturnHandled.current) return;
    const url = new URL(window.location.href);
    const checkout = url.searchParams.get('checkout');
    if (checkout !== 'success' && checkout !== 'canceled') return;
    checkoutReturnHandled.current = true;
    const checkoutSessionId = url.searchParams.get('session_id');
    url.searchParams.delete('checkout');
    url.searchParams.delete('session_id');
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`
    );
    if (checkout === 'canceled') {
      setNotice({ kind: 'info', text: "Checkout canceled. You haven't been charged." });
      return;
    }
    setNotice({ kind: 'info', text: 'Confirming your subscription…' });
    void (async () => {
      try {
        const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/billing/sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ checkoutSessionId }),
        });
        const data = (await res.json().catch(() => null)) as {
          billing?: WorkspaceBillingView;
        } | null;
        if (!res.ok || !data?.billing) throw new Error('refresh failed');
        setBilling(data.billing);
        setNotice({
          kind: 'info',
          text: isBillingEntitledStatus(data.billing.status)
            ? 'Thanks! Paper Cloud is active for this workspace.'
            : 'Thanks! Your payment is still processing. This page shows the subscription once Stripe confirms it.',
        });
      } catch {
        setNotice({
          kind: 'info',
          text: 'Thanks! Your subscription shows here as soon as Stripe confirms it. Refresh in a moment.',
        });
      }
    })();
  }, [workspaceId]);

  const openStripe = useCallback(
    async (target: Exclude<Busy, null>) => {
      setBusy(target);
      setNotice(null);
      try {
        const action = target === 'portal' ? 'portal' : 'checkout';
        const res = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/billing/${action}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(target === 'portal' ? {} : { interval: target }),
          }
        );
        const data = (await res.json().catch(() => null)) as {
          url?: string;
          error?: string;
        } | null;
        if (!res.ok || !data?.url) {
          setNotice({ kind: 'error', text: data?.error ?? 'Could not open billing. Try again.' });
          setBusy(null);
          return;
        }
        // Stays busy while the browser leaves for Stripe.
        window.location.assign(data.url);
      } catch {
        setNotice({
          kind: 'error',
          text: 'Could not open billing. Check your connection and try again.',
        });
        setBusy(null);
      }
    },
    [workspaceId]
  );

  if (!billing) {
    return (
      <div>
        <h1 className={sectionTitleClass}>Billing</h1>
        <p className="mt-1 text-xs text-neutral-500">
          Billing details are unavailable right now. Try again in a moment.
        </p>
      </div>
    );
  }

  const managed = isBillingManagedStatus(billing.status);
  const entitled = isBillingEntitledStatus(billing.status);
  const badge = statusBadge(billing.status);
  const detail = statusDetail(billing);

  return (
    <div>
      <h1 className={sectionTitleClass}>Billing</h1>
      <p className="mt-1 text-xs text-neutral-500">
        Paper Cloud is billed per workspace and includes every feature. AI runs on your own
        OpenRouter key.
      </p>

      <div className="mt-6 max-w-md space-y-6">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-medium text-neutral-800">{planLabel(billing)}</p>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${badge.className}`}
            >
              {badge.label}
            </span>
          </div>
          {detail ? <p className="text-[11px] leading-snug text-neutral-500">{detail}</p> : null}
        </div>

        {billing.billingRequired && !entitled ? (
          <p className="rounded-md bg-amber-50 px-2 py-1.5 text-[11px] leading-snug text-amber-900">
            New recordings and uploads are paused for this workspace until it has an active
            subscription. Existing meetings stay available to read, export and delete.
          </p>
        ) : null}

        {billing.isOwner ? (
          <div className="space-y-4">
            {!managed ? (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  {planOrder.map((interval) => (
                    <button
                      key={interval}
                      type="button"
                      className={interval === firstPlan ? primaryBtnClass : secondaryBtnClass}
                      disabled={busy !== null || !plans[interval]}
                      onClick={() => void openStripe(interval)}
                    >
                      {busy === interval
                        ? 'Opening checkout…'
                        : `Subscribe ${interval === 'month' ? 'monthly' : 'yearly'} · ${PAPER_CLOUD_PLAN[interval].shortLabel}`}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] leading-snug text-neutral-500">
                  {plans.month || plans.year
                    ? 'Yearly saves two months. Promo codes can be entered at checkout. Cancel any time.'
                    : 'Checkout is not configured on this server yet.'}
                </p>
              </div>
            ) : null}
            {billing.hasBillingAccount ? (
              <div className="space-y-2">
                <button
                  type="button"
                  className={managed ? primaryBtnClass : secondaryBtnClass}
                  disabled={busy !== null}
                  onClick={() => void openStripe('portal')}
                >
                  {busy === 'portal' ? 'Opening…' : 'Manage billing'}
                </button>
                <p className="text-[11px] leading-snug text-neutral-500">
                  Update your card, switch between monthly and yearly, download invoices, or cancel.
                </p>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-[11px] leading-snug text-neutral-500">
            Only the workspace owner can subscribe or change billing.
          </p>
        )}

        {notice ? (
          <p
            role="status"
            className={`text-xs ${notice.kind === 'error' ? 'text-red-600' : 'text-neutral-600'}`}
          >
            {notice.text}
          </p>
        ) : null}
      </div>
    </div>
  );
}
