# Actor Selection and Any-Website Monitoring

Status: product and technical specification. No application behavior has been
changed by this document.

## Goal

Let an operator add a competitor by URL, automatically identify suitable
**verified** Apify Actor integrations for that website, see what each
integration can actually monitor, and choose which available monitoring
capabilities to enable.

The product promise is not “every Actor can scrape every site.” It is:

> REAL-LEAD checks a website against its tested integrations, recommends a
> compatible Actor, and shows the operator exactly what that integration can
> monitor before anything is scheduled.

“Any website” means the app should accept different kinds of reachable public
websites when a supported integration can collect useful data. It does not
promise access to private, blocked, login-only, or otherwise unavailable
content.

## Agreed product behavior

1. The operator enters a competitor name and URL.
2. The app checks the site and identifies its platform and other relevant
   characteristics where possible.
3. The app automatically selects/recommends a suitable Actor from an internal
   catalog of verified integrations.
4. The app presents the Actor's supported monitoring choices, scope,
   limitations, and expected run/cost characteristics. The operator chooses
   which capabilities to enable.
5. The app performs a bounded test run or equivalent validation before
   claiming a capability is ready. The operator sees what was successfully
   read and any unavailable fields.
6. Only the chosen, successfully validated capabilities are scheduled and
   shown as monitored.
7. If no curated integration supports a useful capability for the site, the
   app says so explicitly; it must not create a competitor that appears to be
   monitored but cannot produce alerts.

The operator chooses **what to monitor**. The application chooses/recommends
the compatible Actor; users are not asked to search the Apify Store or interpret
Actor schemas.

## Verified Actor catalog

Actor selection must use a first-party, curated registry in this application,
not arbitrary Actors discovered from a search result or supplied by an end
user. Apify Actors are independently defined programs with their own input
and output contracts; running an unknown Actor can produce incompatible data,
unpredictable charges, or unreviewed behavior.

Each registry entry must declare at least:

- Stable integration key and Apify Actor ID.
- Owner/publisher, reviewed build/version, and review date.
- Supported site platforms, URL patterns, and relevant prerequisites.
- Supported capabilities/signals and any capability-specific scope.
- A typed input builder and validated output parser owned by this codebase.
- Known limitations, access requirements, run limits, and cost model.
- Verification status (`verified` or unavailable); only verified entries are
  eligible for automatic selection.

An Actor becomes `verified` only after its current documentation, input schema,
output shape, pricing, and restrictions have been checked; representative
success and failure cases have been tested; and its parser has contract tests.
Changing an Actor build or schema invalidates or re-runs the relevant checks.
Do not let an LLM make the final Actor choice or pass unvalidated input to an
Actor. Platform/site detection can inform a deterministic ranking of registry
entries; unsupported or ambiguous sites must produce a transparent result.

The automatic recommendation should prefer the narrowest compatible verified
Actor that supports the requested data, subject to the declared scope and cost.
If several distinct integrations are useful, show the compatible capability
sets clearly and allow the operator to choose capabilities. Do not silently run
multiple overlapping paid Actors.

## Capability model and UI

Capabilities are not interchangeable with Actors. One Actor can provide
several capabilities, and one capability can have multiple compatible Actors.
The integration registry maps Actor outputs to the app's stable signal
vocabulary.

The site-analysis/selection screen should show, for each offered capability:

- What data is collected and what change will create an alert.
- Which pages/items are in scope and whether the scope can be configured.
- Whether the capability is confirmed by the test run, inferred, or
  unavailable.
- Known gaps (for example, only public catalogue data).
- Expected schedule/frequency and any material per-run or per-result cost.

Only capabilities supported by a verified integration for this site may be
selected. Existing signal toggles must not imply coverage when no configured
Actor/parser can deliver that signal. Signals without an integrated source
remain visibly unavailable rather than being enabled by default.

For example, an ecommerce Actor may offer product price, catalogue, promotion,
and inventory changes. A generic content crawler may offer page-content or
page-presence changes, within its configured crawl scope. A generic page
crawler must not be presented as a source for reviews, ads, or newsletters
unless a separately verified integration actually collects that data.

## Collection and processing model

### Actor adapters

Every supported Actor needs an adapter with a stable normalized output
contract. Worker processing must use the adapter recorded for that specific
run; it must not guess the dataset shape from arbitrary fields. Actor-specific
logic stays at the adapter boundary, while signal evaluation consumes
normalized observations.

The current product evaluator and `competitor_products` baseline are
Shopify-product-shaped. Preserve their behavior for existing competitors.
Other structured catalogue integrations need explicit output adapters and
compatible baseline semantics before their signals can be enabled.

Generic website-change monitoring needs its own normalized page observation
and baseline, such as page URL plus a stable content representation or
fingerprint. It must define how to avoid noisy alerts from timestamps,
personalized content, navigation, and other volatile page elements. The
selected Actor determines which pages are available to monitor; the UI must
present that scope so the operator can choose among it.

### Run identity and processing

The webhook continues to carry only the Apify run ID. The worker must resolve
the competitor, selected integration, and parser version from its own
`scrape_runs` record, never from webhook-supplied Actor or competitor fields.
Run tracking must therefore record the integration identity (and version) in
addition to the current run/competitor association.

The worker should:

1. Start only Actors selected for that competitor and scheduled capabilities.
2. Record integration identity and requested capabilities for each run.
3. Refetch run status and dataset from Apify as it does today.
4. Validate the dataset against the selected adapter's contract.
5. Treat invalid or empty results as explicit collection/processing failures,
   not as “no changes.”
6. Normalize observations, diff against that source's baseline, and persist
   alerts and baseline changes atomically.
7. Deliver resulting alerts through the existing Supabase Realtime path.

Different Actors may have different useful cadences. Scheduling must avoid
running every selected Actor at the fastest cadence of an unrelated signal.
Compute work by selected Actor/capability and its effective cadence, while
preserving the worker-owned pg-boss schedule model. Run Now should show the
selected capabilities it will request and track each launched Actor run
accurately.

### Persisted configuration

An additive database change will be needed for the verified integration
selected for a competitor, its validated configuration/capability mapping,
and the integration identity on each scrape run. Keep operator-owned desired
configuration distinct from worker-owned run status and results, in line with
the existing column-ownership model. Apply RLS and least-privilege grants for
every new table/column. Existing competitors and signal configuration must
continue working during rollout.

Do not store API credentials, user-provided arbitrary Actor IDs, or
unvalidated Actor input as executable configuration.

## Compatibility with the current app

The current implementation has one hard-coded Shopify Actor. The add flow
uses `readStore()` and `isPipelineMonitorable()` to reject reachable
non-Shopify sites; the worker starts that fixed Actor; the run processor
parses each dataset as Shopify product rows and diffs `competitor_products`.
`signal_configs` stores desired signal toggles, including signals that may be
marked `coming_soon`, but those rows do not themselves establish collection
coverage.

The feature therefore spans more than replacing the constant Actor ID. It
needs the onboarding/competitor UI, the curated registry and site assessment,
persisted integration configuration, Actor-specific worker adapters,
source-appropriate baselines/diffs, schedule reconciliation, run observability,
and tests. Until those surfaces are implemented together, non-Shopify support
must not be advertised as live.

## Safety, reliability, and honest coverage

- Only collect public data that the selected integration is documented and
  tested to access. Respect target-site terms and applicable law.
- A detected platform is evidence for selection, not proof that the site
  exposes a usable feed or will permit a scrape.
- A successful Apify run is not proof of complete or correct results. Validate
  returned data and distinguish blocked, unsupported, empty, partial, and
  successful outcomes.
- Keep timeouts, page/product limits, and cost controls explicit per
  integration. Show material charges before the first paid test/run.
- Never label an unsupported signal “monitored.” Show the specific reason and
  offer a compatible alternative where available.
- Keep the worker as the only pipeline processor; the app enqueues work and
  reads persisted outcomes, consistent with the existing architecture.

## Acceptance criteria

1. A supported Shopify store still receives the existing price, catalogue,
   promotion, and inventory processing without behavioral regression.
2. A reachable non-Shopify site with a verified integration can be assessed,
   gets a deterministic recommendation, and shows only capabilities that
   integration can actually deliver.
3. The user can choose a subset of those capabilities; unselected or
   unsupported capabilities are not scheduled or reported as monitored.
4. A generic website Actor can only enable the page-change capabilities its
   adapter implements; it cannot accidentally activate product, review, ad,
   or newsletter signals.
5. An unsupported site is either rejected with a clear reason or offered a
   verified generic capability; it is never silently saved as an active,
   non-producing monitor.
6. Actor input, dataset parsing, partial/empty results, failures, cost limits,
   and actor-version changes have focused tests.
7. A webhook cannot change which competitor or integration a run belongs to.
8. Adding or migrating integration configuration preserves existing
   competitors, operator-owned settings, RLS, and worker least privilege.

## Suggested delivery order

1. Define the typed registry and actor-adapter contract; add contract tests for
   the existing Shopify integration.
2. Replace the Shopify-only add gate with site assessment and a capability
   selection/confirmation UI, initially keeping Shopify as the only live
   integration.
3. Add generic page-change observations, their baseline/diff, and one verified
   generic crawler integration. Do not enable it until its scope, output,
   noise filtering, and costs are validated.
4. Add other platform-specific integrations one at a time, each with a
   verified manifest, parser, supported-capability mapping, and parity or
   integration tests.
5. Expand monitoring settings and run observability to show selected source,
   supported capabilities, and source-specific failures.

This sequencing makes the architecture extensible without prematurely
claiming that every site or signal is already supported.

## Source references

Apify documents that each Actor has its own input and output contract and that
the caller's JSON is passed as the selected Actor's input:

- [Apify Actor input and output](https://docs.apify.com/actors/running/input-and-output)
- [Apify Run Actor API](https://docs.apify.com/api/v2/actors-runs-post.md)

The current Shopify integration explicitly documents Shopify-only public
catalogue coverage and limitations:

- [Shopify Products Scraper](https://apify.com/trovevault/shopify-products-scraper)
- [Apify anti-scraping techniques](https://docs.apify.com/academy/anti-scraping/techniques)

Relevant implementation:

- [`lib/store-reader.ts`](../lib/store-reader.ts) — platform/store assessment
  and current monitorability gates.
- [`app/actions/competitors.ts`](../app/actions/competitors.ts) — add flow,
  signal seeding, and competitor schedule reconciliation.
- [`lib/signals.ts`](../lib/signals.ts) — signal vocabulary and availability.
- [`worker/handlers/start-scrape.ts`](../worker/handlers/start-scrape.ts) —
  current fixed Shopify Actor and input builder.
- [`worker/handlers/process-apify-run.ts`](../worker/handlers/process-apify-run.ts)
  and [`lib/pipeline/signal-evaluation.ts`](../lib/pipeline/signal-evaluation.ts)
  — current dataset parsing and product diffs.
- [`worker/db.ts`](../worker/db.ts) and
  [`supabase/08-scrape-runs.sql`](../supabase/08-scrape-runs.sql) — run identity
  and worker-owned processing records.
- [`docs/adr/0005-worker-owns-scrape-clock.md`](./adr/0005-worker-owns-scrape-clock.md)
  — worker-owned schedules and run intake.
