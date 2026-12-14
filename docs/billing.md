# Billing (Paper Cloud)

Self-hosting Paper is free and needs none of this. Billing is **off** unless the web app has `STRIPE_SECRET_KEY`. Without it there is no Billing tab in settings, the billing API routes answer 404, and nothing calls Stripe.

Paper Cloud has one plan, **$12/month or $120/year**, billed **per workspace**, with every feature included. Customers bring their own OpenRouter key for AI.

Billing involves two separate switches:

| Switch | Where | Effect |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` (plus the other Stripe vars) | Web app | Shows the Billing section and enables checkout, the customer portal and the webhook. Nothing is blocked. |
| `PAPER_BILLING_REQUIRED=true` | Worker | Blocks **new** recordings and uploads in workspaces without an `active` or `trialing` subscription, and requires each workspace's own OpenRouter key (no platform-key fallback). |

Deploying the Stripe keys without the flag changes nothing for existing users.

## 1. Apply the migration

`apps/workers/migrations/0031_workspace_billing.sql` adds the `workspace_billing` table, with one row per workspace that has started checkout:

```bash
cd apps/workers
bunx wrangler d1 migrations apply DB --local    # local dev
bunx wrangler d1 migrations apply DB --remote   # production D1
```

Local `bun run dev` already applies pending migrations (see `PAPER_D1_MIGRATIONS_TARGET` in [`configuration.md`](configuration.md)).

## 2. Create the product and prices in Stripe

Use test mode first and repeat in live mode when you are ready.

Option A, from the Dashboard:

1. Go to **Product catalog → Add product** and name it **Paper Cloud**.
2. Add a recurring price of **USD 12.00, monthly**.
3. Add a second recurring price on the same product: **USD 120.00, yearly**.
4. Copy both price ids (`price_...`). They become `STRIPE_PRICE_CLOUD_MONTHLY` and `STRIPE_PRICE_CLOUD_YEARLY`.

Option B, with the [Stripe CLI](https://docs.stripe.com/stripe-cli):

```bash
stripe products create --name "Paper Cloud"
stripe prices create --product prod_... --currency usd --unit-amount 1200 -d "recurring[interval]=month"
stripe prices create --product prod_... --currency usd --unit-amount 12000 -d "recurring[interval]=year"
```

Paper only accepts monthly and yearly prices with an interval count of 1. Prices like "every 3 months" still bill correctly but show no interval in settings.

Promotion codes are allowed at checkout. To offer them, create coupons and promotion codes under **Product catalog → Coupons**.

## 3. Configure the customer portal

**Manage billing** opens Stripe's customer portal. Configure it under **Settings → Billing → Customer portal**:

- **Payment methods:** allow customers to update them.
- **Invoice history:** on.
- **Cancellations:** allow, ideally **at the end of the billing period**. Paper shows "Cancels on …" and keeps the workspace entitled until that date.
- **Subscriptions → Customers can switch plans:** on. Add the **Paper Cloud** product with both prices so customers can switch between monthly and yearly.
- Set the default return link to your app origin. Paper also sends its own `return_url` (the workspace's billing settings) on every portal session.

## 4. Add the webhook endpoint

Go to **Developers → Webhooks → Add endpoint**:

- **Endpoint URL:** `https://<your web origin>/api/billing/webhook`
- **API version:** the latest. The app pins `2026-11-18.endive` in `apps/web/lib/billing/stripe.ts`. The handler only reads ids from event payloads and re-fetches every subscription with the pinned version, so older endpoint versions work too.
- **Events:**
  - `checkout.session.completed`
  - `customer.subscription.created`
  - `customer.subscription.updated`
  - `customer.subscription.deleted`
  - `customer.subscription.paused`
  - `customer.subscription.resumed`
  - `invoice.payment_failed`

Copy the endpoint's **signing secret** (`whsec_...`) into `STRIPE_WEBHOOK_SECRET`.

How the handler behaves:

- Every request is verified against the raw body with `STRIPE_WEBHOOK_SECRET`. A missing or invalid `Stripe-Signature` gets a 400.
- Every handled event **re-fetches the subscription from Stripe** and stores its current state, so duplicates and out-of-order deliveries are harmless.
- The Worker ignores a write that is older than what it already stored. It also ignores an ended subscription when the workspace already has a different one that is paying.
- An event Paper cannot attribute to a workspace (for example one created by `stripe trigger`) is acknowledged with `200 {"outcome":"no_workspace"}`.
- If Stripe or the Worker is unreachable, the route answers 5xx so Stripe retries.

## 5. Set the environment variables

**Web app** (the hosting platform's env, or the repo-root `.env` locally):

| Variable | Purpose |
| --- | --- |
| `STRIPE_SECRET_KEY` | Secret API key (`sk_live_...` or `sk_test_...`, or a restricted key with write access to Customers, Checkout Sessions, Customer portal, and read access to Subscriptions). **Enables billing.** |
| `STRIPE_WEBHOOK_SECRET` | Signing secret of the webhook endpoint (`whsec_...`). Without it the webhook answers 503. |
| `STRIPE_PRICE_CLOUD_MONTHLY` | Price id of the USD 12/month price. |
| `STRIPE_PRICE_CLOUD_YEARLY` | Price id of the USD 120/year price. If a price is missing, its Subscribe button is disabled. |
| `AUTH_URL` / `NEXT_PUBLIC_APP_URL` | Already required. Used as the origin of Checkout's success and cancel URLs and the portal return URL. |

**Worker** (`apps/workers`):

| Variable | Purpose |
| --- | --- |
| `PAPER_BILLING_REQUIRED` | `true` (or `1`) turns enforcement on. Any other value, or unset, means off. Set it in the Cloudflare dashboard or with `bunx wrangler secret put PAPER_BILLING_REQUIRED`. Locally, put it in the root `.env`; `bun run dev` copies it to `.dev.vars`. |
| `PAPER_APP_URL` | Already set in `wrangler.toml [vars]`. Used for the billing link in the "subscription required" error. |

The web app and the Worker already share `PAPER_INTERNAL_SECRET`. The billing routes use the same authenticated internal API (`/internal/billing/*`).

## 6. Enforcement (`PAPER_BILLING_REQUIRED`)

When the flag is on, a workspace whose subscription is not `active` or `trialing` cannot:

- start a new recording (`POST /workspaces/:ws/recordings/start`, used by the extension), or
- upload a knowledge document.

These answer HTTP **402**:

```json
{
  "error": "This workspace doesn't have an active Paper Cloud subscription, so new recordings are paused. ...",
  "code": "billing_required",
  "billingUrl": "https://<app>/w/<workspaceId>/settings?section=billing"
}
```

The extension shows the message. Recordings already in progress finish uploading.

Reading, searching, exporting and deleting existing meetings and documents always stay allowed, and so do members, settings and billing.

### Each workspace brings its own OpenRouter key

Paper Cloud's price covers hosting only, so with the flag on AI never runs on the platform `OPENROUTER_API_KEY` for workspace data. A paid workspace that has not saved its own key in **Settings → AI settings**:

- cannot start a recording or upload a knowledge document. These answer HTTP **409** with `"code": "openrouter_key_required"`, a message the extension shows, and `settingsUrl` (`https://<app>/w/<workspaceId>/settings?section=ai`);
- gets the same `openrouter_key_required` message from any AI work that is already queued or that a user starts (transcription, summaries, Ask Paper, translation, search). Nothing falls back to the platform key.

The AI settings panel tells owners and admins the key is required. The weekly digest still goes out without its AI "week in review" for such a workspace.

`past_due`, `unpaid`, `paused`, `incomplete`, `canceled` and "never subscribed" all count as not entitled. Stripe's retry and dunning settings (**Settings → Billing → Subscriptions and emails**) control how long a failed payment stays `past_due` before the subscription is canceled or marked unpaid.

**Rollout order:**

1. Apply the migration.
2. Deploy the web app with the Stripe vars and the Worker without the flag.
3. Let existing workspace owners subscribe and add their OpenRouter keys (this needs `PAPER_BYOK_ENCRYPTION_KEY` set on the Worker).
4. Set `PAPER_BILLING_REQUIRED=true` on the Worker.

Turning the flag on blocks every workspace that has not subscribed or has no OpenRouter key of its own, including old ones.

Only the workspace **owner** can subscribe, open the portal, or see the Subscribe and Manage billing buttons. Other members see the status. The Worker enforces this check, not just the UI.

## 7. Test locally with the Stripe CLI

```bash
stripe login
stripe listen --forward-to localhost:3000/api/billing/webhook
```

`stripe listen` prints a signing secret (`whsec_...`). Put it in the root `.env` as `STRIPE_WEBHOOK_SECRET`, along with your **test-mode** `STRIPE_SECRET_KEY` and the two test price ids, then restart the web app.

1. Sign in as a workspace owner and open **Settings → Billing** (or go to `/billing`).
2. Click **Subscribe monthly** and pay with Stripe's test card `4242 4242 4242 4242`, any future expiry, any CVC.
3. You land back on Billing settings with the subscription active. The page also syncs from the Checkout session, so this works before the webhook arrives. The `stripe listen` terminal shows the events with `200` responses.
4. Click **Manage billing** to switch to yearly or cancel. The Billing section reflects the change after the webhook arrives.
5. Use test clock simulations or the card `4000 0000 0000 0341` (attaches, then fails on charge) to reach `past_due`.

To test enforcement, add `PAPER_BILLING_REQUIRED=true` to the root `.env` and restart the Worker (`bun run dev` in `apps/workers`). Then start a recording in a workspace without a subscription.

`stripe trigger customer.subscription.updated` creates a subscription without Paper metadata, so it only exercises signature checks. The handler acknowledges it as `no_workspace`.

Automated tests (`bun run test`) cover signature rejection, the mapping from Stripe subscriptions to stored state, the owner-only checks, out-of-order webhook safety, and enforcement being off by default. They do not call Stripe.

## Where the code lives

- `apps/workers/migrations/0031_workspace_billing.sql`: table `workspace_billing`.
- `apps/workers/src/lib/workspace-billing.ts`: storage, out-of-order guard, enforcement check.
- `apps/workers/src/routes/billing-internal.ts`: `/internal/billing/{get,set-customer,sync,lookup-customer}`.
- `apps/web/lib/billing/`: Stripe client, checkout and portal actions, webhook handling, state mapping.
- `apps/web/app/api/workspaces/[workspaceId]/billing/{checkout,portal,sync}`: owner-only API routes.
- `apps/web/app/api/billing/webhook`: the Stripe webhook.
- `apps/web/app/billing`: `/billing` sends signed-in users to their workspace's billing settings and signed-out users to `/login` (which also accepts `?next=`). Pass `?workspace=<id>` to choose a workspace.
- `apps/web/app/(dashboard-shell)/w/[workspaceId]/settings/workspace-billing-*.tsx`: the Billing settings section.
- `packages/shared/src/billing/`: plan prices, status rules, shared schemas.
