-- Paper Cloud billing: one Stripe subscription per workspace (see docs/billing.md).
-- Written by the web app through internal Worker routes (`/v1/internal/billing/*`): the Stripe
-- customer when an owner first opens Checkout, the subscription state from Stripe webhooks.
-- A workspace without a row has never been billed. Self-hosted installs never write here.
CREATE TABLE IF NOT EXISTS workspace_billing (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  -- Stripe subscription status as returned by the API (active, trialing, past_due, canceled, unpaid,
  -- incomplete, incomplete_expired, paused). Only active and trialing count as paid.
  status TEXT,
  interval TEXT CHECK (interval IS NULL OR interval IN ('month', 'year')),
  -- Unix seconds: when the current period ends (renewal date), or the scheduled end when canceling.
  current_period_end INTEGER,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0 CHECK (cancel_at_period_end IN (0, 1)),
  -- Unix ms when the stored subscription state was fetched from Stripe. A sync that fetched the same
  -- subscription earlier than the stored one is stale and is skipped (concurrent webhook deliveries).
  stripe_synced_at INTEGER,
  updated_at INTEGER NOT NULL
);

-- Webhook fallback: events for a subscription without workspace metadata resolve by customer.
CREATE INDEX IF NOT EXISTS idx_workspace_billing_customer ON workspace_billing (stripe_customer_id);
