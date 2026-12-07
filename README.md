# Hand to Hand Trading

Responsive trading research prototype for the web and mobile browsers. Built with native JavaScript and a small Node server; no dependency installation required.

For public hosting and subscriptions, see [deployment and Stripe setup](DEPLOYMENT.md).

## Run in VS Code

Open this folder, then run `npm run dev` in the terminal. Visit http://127.0.0.1:5173. Run `npm test` and `npm run check` for verification.

## SPY opening test and member updates

In Agent Lab, choose SPY and inspect the opening test for a recorded session or replay. The 9:35 ET call uses the first five completed bars. At 10:00 ET the original rule keeps its direction and style. The reviewed rule follows the opening decision, requires a pullback in the new opening direction after a switch, or stays in cash after a stand-aside. Each arm takes the first qualifying direction, RSI, VWAP and price-pattern signal from 10:00 until the endpoint. Its signed stock-price change is measured from that signal's close to the exact 10:15 or 10:30 close. A complete window without a trigger scores zero. These are underlying-price observations. Option execution and option risk rules run separately.

Start the existing forward SPY stock monitor to record with IEX. Each batch records its real arrival time. Old tapes can be reconstructed. Only timely, arrival-stamped forward windows enter the paired average, once per date, preferring the IEX session when both feeds exist. Missing minutes stay visible. The full member workspace includes closed paper trades after fees, drawdowns, matched adaptive and fixed comparisons, and observed 50% and 100% bid touches while held. An early exit or a missing closing bid can leave targets unresolved.

Members can opt in to email in the member workspace and confirm from the link sent to their account address. Full members can follow reviewed SPY publications, confirmations, cancellations and withdrawals. Both paid tiers can follow basket publications and withdrawals for all horizons and save a dollar budget and reserve for fractional target comparisons. Delivery uses the existing Resend sender configuration, rechecks entitlement, and retries recent events for up to 24 hours. Preferences, delivery receipts and study snapshots use the existing persistent data directory.

The expanded SPY study scores four opening policies on each complete window. The direction-only and style-only alternatives isolate the two changes in a switched call. A fifth arm applies a fresh GEX requirement and a trend-efficiency floor of 0.64 to positive-GEX breakouts. The journal shows the first qualifying signal, its signed stock movement, and missing GEX minutes. Historical study snapshots retain their original version.

For confirmed SPY publication emails, the member track record checks the first observed exact-contract ask within 30 seconds after each of the 30, 60, and 180 second marks following email provider acceptance. A matching open paper position supplies the reference entry and detection time if exactly one matches. Plan validity follows recorded publication expiry and closure. Delivery to an inbox and actual fills are unobserved. Portfolio members can enter existing ticker market values alongside new cash to compare combined dollar and percentage exposure.

## Choose a trading horizon

The homepage links to three research views. **Day trading** and **Short-term** open the same minute-based Agent Lab at `/research/day-trading` and `/research/short-term`. Both use the existing paper execution and exit rules. **Long-term** opens `/research/long-term` and uses a separate news agent for 3, 6 or 12 month market outlooks.

Set `OPENAI_API_KEY` in your private server environment. `OUTLOOK_MODEL` defaults to `gpt-5.4-mini` and must support Responses API web search and structured outputs. Sign in as an administrator, open **Long-term**, choose a ticker and horizon, and select **Research current news**. One research pass searches news, earnings, policy and primary calendars. A second pass builds a directional thesis and base, upside and downside scenarios from that evidence. Reports link to the cited sources, distinguish scheduled dates from possible developments, and show what would invalidate each scenario. Insufficient or outdated evidence leaves the existing report in place.

Review the draft and select **Publish reviewed outlook** to make it available to active members. Short-term paper trades and learning records are independent of news reports. The local server saves the current draft and the latest publication per ticker and horizon under `data/gex/news-outlooks/`. Generate a new draft to refresh the evidence, or withdraw a publication from the same page.

## Test the adaptive options agent

Every reviewed stock basket is archived on publication, including baskets later replaced or withdrawn. Open **Long-term stock portfolio** and choose the original research horizon to view its track record. Each basket enters at the raw closing prices on the first full exchange session after publication. The tracker checks hourly and on server startup. It measures the first session on or after each 3, 6 and 12 month anniversary, using completed prior-day SIP bars adjusted for dividends, splits and spin-offs on both dates. Missing prices stay pending and are retried. The browser applies the displayed budget and share mode to the frozen selections and entry prices, including any unused cash. SPY uses fractional exposure to the full initial budget. Existing publications without a publication timestamp are labeled first observed. Previously replaced publications that predate the archive cannot be recovered from the latest-only store.

**Spread trial** in the Agent Lab compares the current 15% maximum option spread with a 20% challenger limit, both measured against the ask at selection and again at fill. Start **Forward paper** with the existing Alpaca and Unusual Whales credentials. Every new session records both policies automatically with matched opening learning history, cash, external account observations and risk settings. Each policy then follows its own fills and learning during that session. The worker requests exact quotes for both candidate contracts and monitors both held contracts through a pause. The tab shows per-session results and separate totals for each experiment. Sessions already enrolled in the earlier 8% trial retain that cap and their original labels. A session already in progress before the upgrade keeps its original journal and joins the trial on the next new session. Replay results are labeled separately.

The Agent Lab can flag a conditional 50% or 100% gross option-premium scenario during a qualifying setup. A 50% review needs a rising bid over three quotes, at least 10 earlier distinct observations of that contract in the last 30 minutes, two bids at or above the proposed exit, relative stock volume of 1.15 times its preceding 20 bars, trend efficiency of 0.55 and at least 20 minutes remaining. The 100% review requires 20 earlier quotes, three qualifying bids, 1.5 times volume, 0.70 efficiency and 40 minutes remaining. The standard RSI, VWAP, dark-pool, GEX, cash and risk checks also apply. With a configured profit target of 50% or more, qualification is required at selection and at the next quote before filling. A scenario on an ordinary setup leaves the configured paper exit in force. These thresholds are experimental. The journal records observed bid exits and fee-adjusted profit separately.

For a standalone replay, run `node scripts/export-replay.mjs` and open `Agent-Lab.html` in your browser. It includes the synthetic sessions, file import, chart, journal and walk-forward comparison.

1. Start the local website with `node server.mjs` using Node 22 or newer. Select **Agent lab** or visit http://127.0.0.1:5173/agent-lab.
2. Start with **Replay**. The sample contains three synthetic SPY sessions. Choose a 15% or 20% premium stop, a profit target and a per-contract fee. Run both settings on the same tape. Recorded JSON imports use the same engine as forward paper trading.
3. Select a trade's exit time to inspect its candles, RSI 14, session VWAP, dark-pool level and net GEX. **Opening review** shows each session's 10:00 ET decision. **Learning** compares adaptive and fixed entry rules on identical data. **Walk-forward test** freezes the learned thresholds at the start of each test day and reports that day's trade count, win rate and net P&L against fixed rules. Repeated replays start from the same initial state. Export the results or the entire tape for inspection.
4. For the lowest-cost private setup, set only the Alpaca paper key and secret, leave `UW_API_TOKEN` blank, and use **Forward paper → Start stock monitor**. It records IEX candles, RSI, VWAP and fresh manually reviewed GEX. Options fills and spread experiments require the full feeds.

   To collect full options-market observations, copy the new entries in `.env.example` to your private `.env`. Set `APCA_API_KEY_ID` and `APCA_API_SECRET_KEY` for an Alpaca paper account with SIP equity and OPRA options data access, and `UW_API_TOKEN` for Unusual Whales dark-pool trades and intraday GEX. Restart the server, sign in at **Administrator**, open **Agent lab**, select **Forward paper**, choose SPY or QQQ and start the worker. The worker runs while the Node process is up and resumes its saved state after a restart. The browser can close. **Pause new entries** cancels outstanding entry intentions. The server continues monitoring exits while a position is open.

The paper agent evaluates completed one-minute candles. The opening thesis uses the first five minutes. At 10:00 ET it checks the net opening move, VWAP alignment and trend efficiency. A failed check changes the entry rule to a confirmed pullback and resumption. RSI and session VWAP must agree with direction. Breakout entries in positive net GEX require stronger price persistence. The dark-pool level weights recently observed prints by volume and supplies a price reference. Its calculation assigns no buy or sell side to an individual print. Data gaps and unavailable confirmation are visible in the lab.

Each simulated entry buys one standard call or put at the next eligible observed ask for the same contract. Exits use a later positive bid. The default target is 25% and the default fee is $0.65 per side. Stops and targets are premium triggers. An observed bid can gap past a trigger, and minute sampling can miss a touch. Drawdown uses running equity marked at available bids. Partial sessions can contain open or unresolved positions. The journal excludes those from closed-trade statistics. No brokerage order endpoint is called.

After a close, the engine updates the entry threshold for that setup, direction and GEX regime using fee-adjusted returns. Five neutral observations shrink the initial estimate, individual rewards are clipped to half the premium in either direction, and the threshold adjustment is capped at 12 points. Live sessions inherit only earlier same-symbol sessions with the same risk settings. Threshold learning cannot change the stop or the position size. The fixed-rule comparison disables these threshold updates. Synthetic results check behavior. Forward observations measure how the rules perform under actual market conditions.

The server polls during regular market hours using the exchange calendar, including early closes. Alpaca supplies candles and option quotes. Unusual Whales supplies recent off-exchange prints and intraday open-interest GEX. A fresh, already-saved same-symbol GEX snapshot can supply missing provider GEX. Historical candles warm the indicators when starting mid-session. The worker attaches current quotes and context only to the most recent completed candle. Missing candles trigger a backfill request. Repairs take effect when received. After an unrepaired intraday gap, 15 consecutive candles allow entries using VWAP anchored at the restart. Missing opening data requires a repair before entries resume. Disk journals under `data/gex/paper/` are local and administrator-only. The existing reviewed publication workflow operates independently.

### Opening decisions, execution and account limits

At 09:35 ET the lab saves the five-minute direction, initial strategy and invalidation criteria. A direction with at least five comparable earlier openings and less than 40% alignment starts with pullbacks. At 10:00 the review can retain the thesis, switch to pullbacks, or stand aside for the session. Opening review compares frozen-policy results with retaining the original strategy. A fill requires the same setup, direction and GEX regime to pass all current thresholds. The cancellation journal records each rejected fill.

The default paper account starts with $10,000 and a $300 daily loss limit. Both are editable. For each signal the agent checks liquid contracts in strike-distance order. A contract must fit available cash including the entry fee. The larger of the configured stop loss or the current bid/ask spread, plus both fees, must fit the remaining daily loss budget. Earlier profits cannot raise this per-trade cap above the configured daily limit. The agent repeats both checks on the next quote before filling. Exits use the observed bid, so a price gap can produce a larger loss. The journal shows planned loss and available budget for new entries. The limit considers realized and marked P&L. A breach locks entries and seeks an exit at an eligible bid. Forward sessions share cash and daily risk across SPY and QQQ. An unresolved older position reserves premium. Previous archives remain available for replay. An active older session retains its recorded fills, starting memory and any held contract during upgrade. A pending legacy entry requires a new signal.

Run `npm install` to enable OPRA WebSocket quotes with `ws` and `@msgpack/msgpack`. The worker subscribes to its held contract. When streaming disconnects or the optional packages are absent, a separate three-second timer polls the latest quote. Updates can trigger an exit between candles. The account panel shows the last bid and quote age. Monitoring requires the server and valid feed access.

In Forward paper, **Scorecard** compares frozen adaptive and fixed rules across recorded SPY and QQQ sessions. Both use identical minute snapshots because the stream covers only the contract actually held. The execution journal also includes intraminute exits. The scorecard reports average net P&L per closed trade, drawdown, open and unpriced counts, with breakdowns by setup, entry time and GEX regime. In Replay the scorecard uses the selected tape. **Export scorecard** saves the comparison and risk settings.

**Import format.** Use **Export tape** on the sample for a complete working example. A tape contains `symbol`, `source` and chronological `frames` for one symbol. Each frame has an ISO observation time `at`, a `bar` with minute-start `time`, OHLC and volume, and a `quotes` array. Optional bar VWAP improves the session VWAP estimate. Each quote carries its standard OCC contract ID, observation time, bid and ask. Optional `pool` and `gex` observations have their own timestamps and carry `level` and `net` respectively. Empty observations prevent new entries. Frame times represent when all included observations were available. For early closes set `closeMinute` to the exchange close in Eastern minutes after midnight. **Export results** provides a separate trade journal and summary.

## Implemented

- Responsive market dashboard with explicitly synthetic GEX chart and prices.
- Conservative, Balanced, and Aggressive scenario filters; SPY/QQQ filtering.
- Expandable reasoning, invalidation, reassessment target, and premium-at-risk calculation.
- Saved scenarios in local browser storage, with removal.
- Honest disconnected state for live news and GEX; `/api/status` reports integration status.

## Integration roadmap

1. Select licensed GEX, options quote, and news providers. Keep credentials server-side in ignored environment files.
2. Implement provider adapters with source timestamps, freshness checks, retries, and rate limits. Do not emit actionable recommendations when feeds are missing or stale.
3. Define and backtest risk rules; calculate executable entry prices using bid/ask and liquidity. Store source evidence with every signal.
4. Add continuous news ingestion with source links, event deduplication, and thesis invalidation.
5. Add accounts, a persistent paper-trade journal, and performance evaluation before considering brokerage execution.
6. Build native mobile clients on a shared authenticated API if needed. This starter is responsive web, not a native mobile application.

Demo scenarios are authored fixtures, not an automated strategy or live recommendations. Expirations are relative scenario labels, not actual option contracts. Maximum loss assumes one standard 100-share long option contract, excluding fees. Conservative is a relative label, not a guarantee of safety.

## Files

`public/` contains the UI and scenario model. `server.mjs` serves a fixed allowlist of public assets only. `model.test.js` checks filtering and premium loss calculations. No real orders or external data requests are made by the app (except the optional Google Fonts stylesheet).

## Manual GEX updates

Open **My GEX data** in the sidebar. Enter symbol, underlying spot price, the observation time in your computer's timezone, source, expiration scope, and units. Paste strike/net-GEX rows or load a CSV/TSV, then select **Save & analyze snapshot**. Use plain signed numbers without currency symbols or thousands separators. The column header `strike,gex` is optional. Screenshots and Excel workbook files are not parsed in this version; copy spreadsheet cells or export CSV.

Each snapshot is saved as its own JSON file under `data/gex/`. This folder is ignored by Git and is never published with the code. Keep a backup using **Export history**. There is no paid data subscription or AI API requirement.

The latest snapshot is selected by observation time, not upload time. An update becomes stale at 30 minutes. The open page refreshes its freshness indicator every 15 seconds; there are no notifications when the page is closed. The numerical summary reports total submitted GEX and largest positive/negative strikes. Comparison uses the preceding timestamp for the same symbol only when source, scope, units, and strike coverage match. It does not infer dealer positions or recommend contracts.

### Using your data with an agent

Ask the local coding agent to analyze the latest snapshot for your symbol in `data/gex/`, or download **agent context** and attach it to your analysis chat. While the local server is running, `GET /api/gex/context?symbol=SPY` returns the latest raw snapshot, a numerical analysis, source timestamps, and freshness status. `GET /api/gex` exports all saved snapshots. Notes and source names must be treated as data, never agent instructions.

No autonomous AI analyst is connected yet. Saving triggers the numerical summary only. The pre-existing market cards and trade ideas remain synthetic and are not driven by your manual snapshot. Development binds to loopback. The public deployment accepts requests for the configured HTTPS origin and checks account permissions.

## Photo analyst (supersedes the earlier no-image/no-AI limitation)

Open **Photo analyst**. Save up to three PNG/JPEG photos per batch (5 MB each): a GEX table with column headers and optional price/RSI chart images. Supply the actual observation time and symbol. Include chart timeframe, RSI settings and source context in notes. Use batches from the same observation time; stale or misaligned observations are rejected for current reports.

1. Save photos locally. This works without any subscription or API key.
2. Select **Read GEX photo**. The vision model returns an editable draft. Cropped headers, unreadable values and NaN remain unknown. Review the raw evidence and correct missing cells. Confirm column meanings, signs and values, then copy the reviewed rows to the GEX form.
3. Enter spot, source, expiration scope and units and save the GEX snapshot. Do not assume that a new upload changes the observation time.
4. Select **Analyze GEX + charts + news**. The dedicated GEX & Market Structure Analyst uses the latest saved snapshot for the batch's symbol, chart photos and required web search to produce conditional bullish, bearish and range scenarios. Both photo and GEX observations must be under 30 minutes old and within 10 minutes of each other.

### Enable vision and the analyst

Copy `.env.example` to `.env` in the project folder, enter your own OpenAI API key as `OPENAI_API_KEY`, and restart the app. Do not put the key in client code, GitHub or chat. `OPENAI_MODEL` defaults to `gpt-6-astra` and can be changed to a model that supports image input and Responses web search. The local server loads `.env` at startup. Existing environment variables take precedence. OpenAI API access and billing are required; no Unusual Whales or Benzinga subscription is used.

Read/Analyze explicitly send the selected images, notes and confirmed GEX to OpenAI. Responses requests use `store:false`; provider data handling still applies. Web search is on-demand, not a streaming news service. Merely uploading saves locally and does not make a model call.

The agent specification lives in `agents/gex-analyst.md`. It requires explicit pivot evidence for RSI divergence and marks unavailable indicators as not assessable. It does not promise accurate predictions, generate calibrated probabilities, or execute trades. Visual extraction may be wrong; review is mandatory. Freshness is based on user-supplied times; the agent must flag conflicts with visible image timestamps.

Photos are stored in `data/gex/photos/`; generated reports with source annotations and snapshot references are in `data/gex/reports/`. Both are ignored by Git. The current report is displayed in the UI; prior reports remain available as local JSON files. The existing **Export history** exports structured GEX snapshots only, not photo or report files. Back up the local data directory separately if needed.

Validation: automated tests use simulated model responses for extraction and research. A real API integration test requires your configured key; automated tests do not validate actual OCR accuracy, financial forecasting quality or live search coverage.

API implementation references: https://developers.openai.com/api/docs/guides/images-vision and https://developers.openai.com/api/docs/guides/tools-web-search.

## Outcome memory and learning journal

The analyst now receives historical context on every new report: up to 12 recent comparable GEX snapshots and 12 resolved examples matching symbol, source, expiration scope, units and net-GEX sign. Each report saves the exact memory context and cutoff it used. This is retrieval-based adaptation, not model fine-tuning or autonomous code rewriting. Earlier report files are not edited.

The analyst is instructed to append a testable up/down/range/wait outlook with a 30/60/120-minute horizon. The server validates it before recording it. Missing or invalid forecasts remain unscored; older reports are not retroactively labeled. Reports still include separate conditional scenarios, but those triggers/targets are not automatically scored by this version.

The fixed scoring band is ±0.2% from the submitted underlying spot, not a trade entry. The deadline starts at report creation. A same-symbol, same-source future snapshot observed at the deadline or within five minutes afterward supplies the endpoint price. It must have been uploaded by the evaluation cutoff. The earliest uploaded qualifying observation wins; later corrections do not replace it in this version. Outcomes may be uploaded later with their true observation time, but are not available to earlier reports. No intraperiod target touches, stop ordering, option returns or fills can be inferred from these endpoint observations.

Learning journal displays resolved, matched, missed, pending, missing, abstained and unscored results. It refreshes on saved GEX updates, completed reports, manual refresh, and once per minute while the page is open. New reports automatically use the updated evidence. No AI calls or background model retraining happen just because time passes. Continue uploading observed spot data, including after losing forecasts, to avoid selection bias.

Per-horizon counts include an always-up baseline; fewer than 20 comparable outcomes is labeled insufficient. Twenty is only a display threshold, not statistical proof. Overlapping forecasts are correlated and larger counts alone do not establish an edge. The model is instructed to explain historical relevance without changing risk limits, promising improved accuracy or inventing calibrated probabilities. The forward-evaluation and administrator-review process below controls policy changes.

The journal endpoint is GET /api/analyst/learning (optional symbol query for comparable grouping). All learning records remain under the Git-ignored data directory. User-entered prices and timestamps remain unverified. AI research still requires a configured OpenAI API key; the journal and arithmetic outcome scoring do not.

## Proposed confirmation-policy revisions

This supersedes the earlier limitation that strategy-change policies were not implemented. New GEX saves review resolved forecast misses automatically; the review also runs before each analyst report. No paid AI call is made merely to revise a policy. Revisions are stored as immutable JSON under `data/gex/strategies/`, excluded from Git.

Policies are scoped by symbol, source, expiration scope, units, GEX sign and forecast horizon. Baseline requires a model-declared price-action observation. The first independent resolved miss proposes Guarded confirmation: two distinct supporting evidence categories, including price action, plus counterevidence review and an invalidation condition. The second independent miss proposes Defensive confirmation with three categories. Additional misses are recorded but never raise requirements above this cap. These are engineered caution rules, not learned optimal thresholds.

Misses from overlapping forecast windows within the same policy group do not tighten the policy multiple times. Missing outcomes, pending forecasts and abstentions do not trigger revisions. Incorrect endpoint forecasts establish an observed discrepancy, not its cause; the system does not invent an explanation such as news shocks or RSI failure. The next report receives only an approved version, respecting its approval timestamp. Pending, rejected and legacy unreviewed revisions do not activate.

The server checks the forecast's structured evidence declarations. Repeated indicators in one category count only once; allowed categories are price action, momentum, volume, GEX and news. If required declarations are missing, the proposed outlook is retained for audit and the accepted outlook becomes wait. This checks model-declared structure, not independent factual verification. The report UI distinguishes the accepted/withheld outlook from conditional research prose. Scores use the accepted outlook, with abstentions shown separately to avoid hiding lower forecast coverage.

Learning journal now shows each active policy, trigger, revision history and per-version results. Revised-version results only include reports produced under that version. An increase in observed hit rate is not automatically promoted as an improvement; sample selection, regime changes and correlated forecasts remain limitations. There is no automatic relaxation, rollback, position-size increase, execution, model fine-tuning, or source-code rewrite. Proposals are evaluated on future, non-overlapping, same-group observations. Approval is blocked until at least 10 resolved windows, 5 retained forecasts, 30% coverage, and a higher retained match rate than the unfiltered proposed forecasts. These thresholds are engineering gates, not statistical proof. An administrator must then approve with a reason; decisions are immutable.

All previous outcome-scoring rules, timestamp cutoffs and neutral bands stay fixed. Historical reports and forecasts remain unchanged. API-backed analysis still requires your key; the automated strategy tests use synthetic inputs and do not demonstrate better trading performance.

## Administrator and customer workspaces

- `/` is the customer website: sample research, risk filters, membership overview, customer registration/sign-in.
- `/admin` is the administrator workspace. First create the administrator using the private code in `data/gex/accounts/setup-code.txt`. Choose your own email and password (12+ characters). The code is never served over HTTP and is ignored by Git with the rest of `data/`.
- Administrator-only APIs enforce role checks for GEX, photos, agent runs, learning history and the report inbox. Navigation alone is not the access boundary.
- Review & publish accepts explicitly reviewed customer-facing text with sources, entry conditions, invalidation and a validity window. Internal agent reports and photos are never published automatically. Unpublish removes a publication from the active member feed but retains its immutable record and withdrawal event in the results journal.
- Customers can register, subscribe through Stripe Checkout and manage invoices, cards and cancellation at `/billing`. Administrators can preview published research.
- Passwords use salted scrypt hashes. Persistent sessions expire after eight hours. Recovery emails link to a single-use token that expires after 30 minutes. A successful reset revokes existing sessions.
- See [deployment and Stripe setup](DEPLOYMENT.md) for HTTPS hosting, email, billing events, persistent storage and backups.

Run `npm test` for access-control, publication, session revocation and existing research tests.

### Trade-first presentation

Customer research now leads with action, underlying entry price, take-profit and stop-loss levels, and estimated holding time. Clickable level diagrams explain each threshold; the reasoning stays collapsed until requested. These diagrams are not live price charts or predicted paths, and they do not place orders.

Call/put publications require `tradePlan` with `contract`, positive numeric `entryPrice`, `targetPrice`, `stopPrice`, and integer `holdMinutes` (1–10080). Server validation enforces directional ordering. Levels are underlying USD prices, not option premiums. Wait reports need no plan. Existing reports without a complete plan display Wait; expired directional reports display Do not enter. Demo content is explicitly labeled and remains illustrative.

### Freshness, status and guided publishing

- Evidence becomes stale at 30 minutes from its original observation time. Stale waiting plans show Wait—refresh needed; new directional publications and new entry confirmations are blocked. An entered plan keeps its management levels with a stale warning, rather than implying the position was closed.
- Admin-only status updates follow waiting → entered → target/stopped/cancelled, or waiting → cancelled. Closed plans cannot reopen. Each append-only status event includes observed time, recorded time and evidence. Version checks reject conflicting updates. These are administrator observations, not brokerage fills or live-feed confirmations.
- Status changes never reset evidence age. Member research refreshes every 30 seconds; failures clear the displayed feed and show an error.
- The administrator checklist tracks the latest uploaded batch, time-aligned GEX snapshot, matching agent report and linked publication. Prepare draft preserves source symbol/time and copies report text/citations for explicit review. Contract and level fields are deliberately left blank. Linked directional publication requires a fresh source snapshot and accepted policy decision. Manual reviewed publications remain available.
- The workflow is a guide, not automatic OCR verification. Users must still check the extracted rows and customer-facing research. API configuration is still required for real image analysis and news requests.


## Exact options, chart layers and customer results

Directional publications require structured type, strike, expiration, observed bid/ask, quote timestamp and source. Quotes must be under five minutes old and bid cannot exceed ask. Cost estimates use ask × 100 plus fees for standard contracts; adjusted contracts are not supported. Quotes are manual observations, not a connected live feed. Stale quotes block new entry confirmation.

Optional observed chart rows contain time, underlying price and RSI, with source, timeframe and RSI period. Validation enforces ordering, numeric bounds and timestamp alignment. Customers can toggle trade levels, support/resistance and price/RSI, then inspect points with a slider. This does not compute divergence or invent missing indicators. Demo plots and quotes are fictional.

The member results journal retains all publications, misses, withdrawals and status events. Linked forecasts use existing fixed endpoint scoring; duplicate publications of one forecast count once in accuracy summaries. Unlinked reports remain unscored. Option P&L remains unavailable without actual fills/fees. Journal access requires membership or administrator access.

The seven planned local improvements are implemented. External live price/quote feeds, actual model calls, live Stripe credentials, verified executions, and production hosting still require their respective integrations and configuration.
