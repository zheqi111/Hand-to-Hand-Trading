# Launch Hand to Hand

Run one Node 22 or newer process on a persistent filesystem. The included Docker Compose configuration uses Node 24 and Caddy for HTTPS. Accounts, sessions, billing records, journals and research share the app volume. Local development still starts on loopback with `node server.mjs`.

## Lowest-cost private setup

Leave `UW_API_TOKEN` empty and configure only your Alpaca paper account's `APCA_API_KEY_ID` and `APCA_API_SECRET_KEY` for the intraday worker. Sign in as administrator, open Agent Lab, choose Forward paper, select SPY or QQQ and choose **Start stock monitor**. During the regular session the server records completed one-minute IEX candles for RSI 14 and volume-weighted price. IEX covers one exchange, so these values can differ from consolidated figures. Check the candle's timestamp.

In **Photo analyst**, save your screenshot, then save the reviewed numerical snapshot in **My GEX data**. Entering the rows manually needs no OpenAI key. The monitor accepts matching-symbol snapshots for less than 30 minutes from the source time. It does not request paid market feeds or create options fills. IEX sessions are excluded from options performance statistics.

When you have SIP and OPRA access and want the options experiment, set `UW_API_TOKEN` on the server and restart. The established full-data strategy uses separate session archives. Before offering market data to subscribers, confirm the provider's terms for your intended display and usage.

## Configure Stripe and recovery email

1. Copy `.env.example` to a private `.env`. Set `PUBLIC_ORIGIN` to the full public HTTPS origin, such as `https://research.example.com`. Point that hostname at the host. Keep environment files out of version control.
2. Start with a Stripe sandbox secret key in `STRIPE_SECRET_KEY`. From the repository root, run `node --env-file=.env scripts/configure-stripe.mjs`. This creates or reuses separate USD 26.99 full and USD 7.99 long-term monthly prices, a portal configuration for invoices, cards and end-of-period cancellations, and a signed webhook endpoint at `/api/billing/webhook`. The provisioning key needs permission to manage those resources. The script writes the resulting settings to a private `.env.stripe.test` file. Transfer `STRIPE_PRICE_ID`, `STRIPE_LONG_TERM_PRICE_ID`, `STRIPE_PORTAL_CONFIG_ID` and `STRIPE_WEBHOOK_SECRET` to the host's private environment. The app also needs the corresponding Stripe API key. If an endpoint already exists, retrieve its signing secret from Stripe Workbench.
3. To configure Stripe manually, create separate products with active, fixed USD 26.99 and USD 7.99 recurring monthly prices. Enable invoice history, payment method changes and cancellation at period end in the customer portal. Register snapshot events for Checkout Session completion, subscription creation, updates, deletion, pause and resume, invoice payment and payment failure. The provisioning script contains the exact event names. Its API calls use the June 30, 2025 Basil version.
4. Verify a sending domain in Resend. Set `RESEND_API_KEY` and `RESET_EMAIL_FROM` to an authorized key and sender. Reset links expire in 30 minutes. A successful reset invalidates earlier sessions on every device. Configure sending without email click tracking to preserve the URL fragment in reset links.
5. Run the sandbox acceptance steps below before enabling live billing. Use separate data volumes and environments for sandbox and live accounts. Run the setup command with the live key for the production origin. The live configuration is written to `.env.stripe.live`. Keep the signing secret, price and portal configuration in the same Stripe account and mode.

## Deploy

On a Docker host with Compose, allow inbound 80 and 443 for Caddy, set the private environment, and run `docker compose up -d --build`. Only Caddy publishes ports. It preserves the original host, terminates TLS, and supplies the trusted client address. Set up the first administrator at `/admin` with the private code from the app volume at `/var/lib/hand-to-hand/accounts/setup-code.txt`. Read it only in the host's private terminal.

For an existing installation, stop the old Node process, back up its data and copy the **contents** of the old `data/gex` directory into the new app volume before first startup. Preserve relative paths and give the container's node user read and write access. The existing account and research formats are supported. Users with an old in-memory session sign in once after upgrading.

For a managed host, mount a persistent disk, set `NODE_ENV=production`, `DATA_DIR`, `PUBLIC_ORIGIN`, and the provider's `PORT`. Route traffic through its HTTPS proxy. Leave `TRUST_PROXY` unset unless the backend is private and your sole ingress overwrites `X-Real-IP`. The file store and its write locks support a single app process. Keep forwarding the configured public Host header. A static file host cannot run the API or Stripe webhooks.

## Back up and restore

From the Compose project directory, run `sh scripts/backup.sh /private/backups/hand-to-hand`. The script briefly stops the app for a consistent snapshot, verifies the archive is readable, and restarts the app if it was running. Schedule it using the host scheduler at a suitable interval, and copy completed archives to access-controlled, encrypted off-host storage. Back up deployment secrets separately in your secret manager.

Restore to an empty volume in a separate Compose project first. With its app stopped, run `docker compose run --rm -T --no-deps --entrypoint tar app -C /var/lib/hand-to-hand -xzf - < archive.tar.gz`. Start the restored instance with its matching environment. Verify login and a known publication. Reconcile active subscriptions with Stripe after restoring an older backup. The billing page refreshes an existing customer's subscription against Stripe. Keep both the account and Stripe customer mapping together.

## Publish long-term stock research

Open the stock portfolio from the Long-term page as an administrator. Choose a horizon and 2 to 20 companies. Research basket runs the existing news agent for each company using the configured OpenAI provider. Review the cited theses and downside cases, then publish. Both paid tiers can size published baskets. The homepage shows the first third of eligible holdings in the latest qualifying published basket, rounded down. A publication needs at least three qualifying holdings for a free preview. Visitors see a labeled example while no current basket qualifies. For a stock to receive an allocation, the thesis and a dated driver must cite a research note for that company published within 90 days of analysis. The portfolio shows that driver and the conditions that would invalidate the thesis. Regenerate and publish an older basket to attach this evidence. Whole-share sizing keeps the unpriced portion in cash and requires an affordable pair. Only the full tier can read intraday member reports and the results journal. Dollar sizing works without quote credentials. Whole-share estimates use the existing Alpaca credentials for timestamped IEX trades. Account budgets stay in the browser.

## Sandbox acceptance

- Register a customer, open Billing and start checkout. Confirm USD 7.99 for long-term research and USD 26.99 for full access. Use a Stripe test card in sandbox. The signed callback activates the matching paid subscription. Returning to the site alone cannot activate it.
- Open Manage billing and view the invoice. Test a failed renewal and a subsequent payment with Stripe sandbox tools. Access is suspended on an unpaid renewal and returns after the current subscription is active with a paid invoice.
- Cancel at period end. Check the end date on Billing and access until the paid period ends. Test duplicate webhook deliveries in Workbench. Confirm responses are successful and membership reflects current Stripe state.
- Request a reset for a test mailbox, use the emailed link, and verify the old password and sessions stop working. Restart the service and verify that an unrelated signed-in session survives.
- Check `/api/status`, then open the Agent Lab and run the sample replay. Live market data and news require their own provider credentials.

The pull request runs service tests, browser smoke tests with simulated payment and email providers, and the container build. Sandbox acceptance with your Stripe account and verified mailbox exercises the external integrations.
