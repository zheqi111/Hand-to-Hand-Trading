# Production stock research

The root page uses the server's IEX signal desk. The old practice briefing lives at /practice. Agent Lab is a separate paper environment. No orders are sent.

## Feed and access

Set APCA_API_KEY_ID and APCA_API_SECRET_KEY on the Railway service for a paper account with IEX access. The service checks the trading calendar, including early closes, then polls for completed one-minute bars. It checks a six-symbol universe and does not use OPRA, GEX or dark-pool information for these stock signals. Missing or stale observations produce no signals. Status is visible at /api/market/signals. Anonymous requests never include price levels or decisions.

Administrators can sign in at /admin and return to / to verify the scanner privately. Confirm rights for displaying derived prices, indicators and signals to paying customers with your provider and review the paid research business with a qualified adviser before setting MEMBER_SIGNALS_APPROVED=1. This enables detailed output for paid Full members and allows the plan to be sold when the other checks pass. Turning this off does not cancel or refund existing subscriptions.

## Stripe launch

Use a verified Stripe business account eligible for this business. Keep test credentials out of production. Store credentials as sealed Railway variables. Never commit them.

* STRIPE_SECRET_KEY should be a restricted live key. Allow price, subscription, invoice, webhook endpoint and billing portal configuration reads, plus customer, Checkout Session and billing portal session operations used by billing.mjs.
* STRIPE_PRICE_ID is the live Full monthly price of 26.99 USD. STRIPE_LONG_TERM_PRICE_ID is the live Long Term monthly price of 7.99 USD. Use licensed per-unit prices.
* STRIPE_PORTAL_CONFIG_ID must be live and active, support cancellation at period end, and disable subscription updates that could bypass the plan checks.
* Set the live destination to https://hand-to-hand-trading-production.up.railway.app/api/billing/webhook and save its signing secret as STRIPE_WEBHOOK_SECRET. Subscribe to checkout.session.completed, checkout.session.async_payment_succeeded, invoice.paid, invoice.payment_failed, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted, customer.subscription.paused and customer.subscription.resumed.
* Confirm PUBLIC_ORIGIN matches the public host. Keep the production volume mounted. Production memberships are stored separately from earlier sandbox files in billing-live. Check any existing live subscription records before switching environments.

The account endpoint exposes per-plan availability. Full uses the market feed and distribution setting. Long Term requires a current reviewed basket with a publishable preview. Publishing a basket is an administrator action. Use the Stripe dashboard to check signed event delivery before inviting customers. Review customer support, cancellation, taxes and disclosures before launching. The checkout return URL does not grant access.

## Checks

Run node --test signal-desk.test.mjs launch-gates.test.mjs and node demo/build.mjs --check. The Docker build also runs those checks without production keys. The tests exercise a simulated payment lifecycle without charging a card.
