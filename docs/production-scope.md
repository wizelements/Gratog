# Taste of Gratitude production recovery scope — 2026-12-05

## Decision and authority

**GO for bounded source repairs; HOLD for merge, checkout activation, inventory reconciliation writes, database cutover and production release.** This document is written before implementation. Acceptance criteria below are thresholds, not passes. Receipts and final disposition belong in `docs/production-evidence/2026-12-05/`.

Owner contract: recover useful existing work, protect revenue, preserve prices/descriptions/menu/channel visibility/inventory/payment state, no production customer mutations or real purchases. Work in an isolated checkout. No new hosting, paid services, toolchains, agent jobs or database authority. A source-only draft may be published; it is not release authority.

## Observed state and recovery lineage

- Canonical GitHub repository: https://github.com/wizelements/Gratog (public, default `main`, linked account has push permission). Fresh main `a9353bf21d6ea68f5456e7ca7977cb7ec50fe88a`.
- PR #110 is **merged**, merge `163cd06a5dec9a5c6ee246234f51acba8a7a93d2`; its text and old green checks are not evidence for this revision. Main includes a later generated-benefit-story claim correction.
- Vercel `gratog`, project `prj_HnwKt5XyWC1Evcrv3mZLa3cdpDcG`, production `dpl_KVo3qJdfuMRgAPSsRKJeHAmsNSHJ`, reports READY at main SHA above. `gratog-spzn` is a second connected project; ownership of that duplicate deployment path remains a release concern. No settings changed.
- Recover PR #121 (`fix/square-inventory-variation-webhook-20261204`) at `ac8827f4b5a5f573d6557f06d5c401c269d79a68`; it is layered on storefront PR #120 (`d6620a070f65eae0a33339911d1a3f92817e3a2b`). New isolated branch `ehla/gratog-reconciliation-20261205` targets #121's branch, not main. No edits to existing branches/worktrees.
- Shared September checkout `.openclaw/workspace/Gratog` is clean at `0f483d4ac54d508a22181d00360d5be3cc81d4ec`. October release checkout at `8e21c66f...` contains untracked catalog receipts/scripts; integrated-preview checkout at `fcfb3def...` has two modified files; PR52 checkout at `16f7e779...` has untracked evidence. All preserved. New clone lives under this job's `gratog-recovery/`.
- Existing overlapping drafts to recover, not replace: #75 inventory REST readback; #73 uncertain payment outcomes; #70 payment/webhook certification; #76 Turso sandbox; #74 and #118 bundle proposals (prefer #118's guarded 4/6 distinct flavor foundation after review); #100 notification provider acceptance; #109 and #119 market directions; #120 storefront; #121 Square safety. #121 includes #100-style notification repairs. Issues #24, #39, #49, #60, #95 remain external/runtime closure registers; #111 owns Melon Rita source-description preservation.
- Current architecture: Next.js App Router, Square REST/SDK, Mongo inventory/orders/webhook paths and partially integrated Turso paths, Resend/Twilio notification code, Vercel. Do not assume a document calling Turso authoritative proves actual runtime routing. `lib/db-optimized.ts` still backs legacy commerce with Mongo.
- Fresh public GET-only audit at 2026-12-05T12:49:00Z: 14 checks PASS, 3 BLOCKED, 2 NOT_PROVEN, 3 NOT_TESTED, `certified:false`. Eight approved storefront entries; zero checkout-ready. Calm Waters, SuppleMint, Kissed by Gods, APG and Herbal Vibe show negative stock; Gracious Roots and Passion Guava Pineapple absent from direct feed; Melon Rita reports four. October 31 merchant counts are stale historical evidence. See `public-commerce-audit.json`. Names/prices matched by that script do not prove canonical merchant identity or current recipe approval. Its source checks inspect the candidate, not deployed source; no Square write is required or authorized by its generic conclusion.
- Existing six dependency-free merchant-guard assertions passed locally; no full application build/runtime certification yet. Phone observed ~477 MB available RAM / 11 GB disk; no local dependency install or full Next build planned.

## Customer value, alternatives and commercial test

Customer: Taste of Gratitude merchant and buyers choosing bottled drinks for confirmed market pickup. Validated evidence is an existing public catalog, Square-connected health response and existing merchant count artifact. Paid-order volume, conversion, costs and profit are **not validated** by this task.

Value hypothesis: accurate variation-level stock and truthful checkout reduce failed orders, overselling and manual refunds. Revenue path is existing approved product sales and only later approved distinct-flavor 4/6 bundles. No new menu, prices or bundle launch here.

Alternative: Square Online already offers a hosted store with inventory/order integration (https://squareup.com/us/en/online-store, checked 2026-12-05). Merchant-managed Square POS plus manual confirmed pickup is an operational fallback, subject to merchant choice. A platform rewrite adds migration/rollback cost without resolving physical stock. Preserve this architecture for the narrow fixes; assess merging or retiring duplicate checkout implementations only after runtime routing is proven. Do not modernize frameworks or migrate storage in this patch.

Business metrics (baseline unknown unless stated): successful orders = unique provider-COMPLETED orders with matching ledger/fulfillment acceptance; reconciliation error rate = unresolved eligible variation/location mismatches / compared rows; checkout conversion = successful unique orders / eligible checkout starts; gross margin = net sales less ingredients, packaging, payment fees and fulfillment costs / net sales. Report refunds separately. Current audit has 0/8 checkout-ready items, not zero lifetime sales. Smallest next paid offer: merchant-approved, fixed-scope inventory/checkout recovery service for the existing menu, with one recounted pickup SKU as the first transaction pilot after gates. Price and bundle margins require owner approval; no sales claim or invented ROI.

## Source defects and bounded implementation

1. `readSquareLiveInventory` compares `calculated_at` lexically. Timezone offsets can choose an older positive count; conflicting rows at one instant are arrival-order dependent. `Number(null/false)` invents zero; fractional/invalid data, malformed successful bodies and provider errors require explicit handling.
2. `syncInventoryWithCatalog` reads then writes `currentStock`, `stockSource`, `stockVerifiedAt`. A concurrent debit or webhook invalidation can be overwritten by its stale snapshot. Recovery must never recreate spendable inventory. This race is recorded for a separately verified atomic catalog-sync correction; it is not fixed by deterministic REST reads.
3. Webhook observations use a non-unique compound upsert; global event dedup is find-then-write, accepts a shared `unknown` ID, and does not provide payment single-flight. Invalidation is also read-then-write. Signed receipt is not authoritative stock or an atomic hold. These need a separately reviewed persistence migration and route-level concurrency checks before release.
4. Precharge stock reads and post-charge debits do not prevent two purchasers from buying the last unit. Do not enable checkout until the runtime ledger and durable reserve/settle/release/unknown-payment recovery are independently proved.

This increment implements deterministic, conservative Square REST count reduction with exact timestamp ordering, malformed-input quarantine, replay/conflict tests and provider failure handling. It exercises the existing variation checkout guard against the resulting counts. It introduces no persistence schema or stock writes. A branch-only Vercel deployment exclusion prevents automatic preview provisioning from unverified credentials. Existing contract tests will be updated only where fixture timestamps were not valid provider timestamps.

Non-goals: live stock repair, menu publication, recipe/description edits, pricing, payment/refund or customer data mutation, bundle activation, new checkout implementation, dependency upgrade, Mongo/Turso cutover, production release, claims of full no-oversell certification.

## Security, data and privacy

Use exact variation ID + location + IN_STOCK, never parent aggregate or name to admit payment. Missing/negative/ambiguous/invalid data stays non-purchasable. Square readback timestamp is last count change, not fetch time; an old unchanged count from a fresh authenticated read is not automatically stale. Never combine locations. Preserve raw negative semantics as an unsafe count status, without exposing it as purchasable.

Square HMAC uses raw body + exact registered notification URL and constant-time comparison; assert URL/proxy configuration in sandbox. Persistence failures must be retryable; replay must not double-charge/debit/notify; out-of-order notices cannot overwrite later verified evidence. No secret files opened or committed. Tests use explicit synthetic tokens/IDs, no customer data or provider calls. Public evidence contains product IDs only. Credentials remain in protected owner-managed contexts, not chat or artifacts.

Melon Rita (#111): no source-description write in this job. Any future description-only proposal requires authenticated before/after item version, menu/channel membership, archive state, prices and variation IDs; exact equality of all non-description fields, confirmed recipe/allergens, conditional version write and separate explicit merchant authority. Do not add it to an ordering menu to satisfy Dashboard validation.

## UX/accessibility and reliability budgets

Preserve all current pages and availability. Future staging acceptance: 360px mobile layout without horizontal scrolling; keyboard access and visible focus; named quantity/buttons/errors; stock updates announced; sold-out vs unknown distinguished; cart retained on recoverable failures; zero critical/serious automated accessibility findings plus manual A16/Safari review. No fabricated stock countdown or unsupported health copy.

Baseline six Node checks ~1.35s on phone. Narrow fixture suite budget <10s, one process, no dependency install, bounded 1000-ID batches and at most 40 pages as existing code. REST reduction O(rows); each duplicate reduces in constant time; no added network calls. A bounded read deadline should fit existing 30s general / 60s payment route ceilings; provider latency SLO requires staging measurements before choosing a production timeout. Zero admission of conflicting/malformed counts is the correctness budget. App p95 response, LCP and conversion baselines remain unmeasured; proposed staging targets p95 inventory read <3s and LCP <2.5s require measurement and owner acceptance, not a pass claim.

## Milestones and acceptance matrix

M0 recover exact upstream/worktrees and public audit; M1 commit this scope; M2 red/green deterministic repair; M3 diff challenge and independent CI; M4 protected sandbox/ledger/merchant proof; M5 release authorization and rollback rehearsal. M4/M5 require external inputs and are not bypassed by M2.

| Gate | Threshold / exact command or procedure | Initial status |
|---|---|---|
| Deterministic reconciliation | `node --test tests/release/square-inventory-readback.node.mjs`: all valid row permutations/pages/replays converge; same-time conflict never purchasable; offsets and sub-ms precision order correctly; malformed/negative/missing input denied | NOT RUN (to be added) |
| Known variation/order safety | `node --experimental-strip-types --test tests/release/square-merchant-guard.node.mjs`; exact variation/quantity/price/location; fake lines denied | Baseline 6/6, re-run after diff |
| Existing inventory and claims regressions | `npx vitest run tests/square-inventory-truth.test.ts tests/square-inventory-count-event.test.ts tests/square-canonical-variation.test.ts tests/square-inventory-reconciliation.test.ts tests/public-product-copy-claims.test.ts`; verify claims filename before running | NOT RUN |
| Code health | `git diff --check`; `npm run typecheck:ci`; `npm run build` in existing Linux CI on immutable head, no secret-bearing app build | NOT RUN |
| Schema/migration/rollback | No schema change in this increment. For inherited observer/ledger work: isolated Mongo/Turso baseline backup, apply reviewed migrations twice, reverse into fresh clone, compare row/financial hashes and indexes; zero differences. Do not drop production history | Inherited release gate OPEN |
| No oversell | Disposable actual authoritative DB: two+ simultaneous buyers / one unit, at most one reserve/capture; retry same key, conflicting payload, crash before/after capture, timeout/429/5xx, release/settle/refund once; POS sell race accounted for | OPEN, read guard is insufficient |
| Webhook security/replay | Signed sandbox delivery to exact app URL; invalid/missing signature denied; duplicate concurrent event, stale/out-of-order, partial batch and failed persistence recovery; one durable receipt/side effect; restart and verify | OPEN |
| Bundles/cart | Recover #118; 4 or 6 distinct canonical flavors, alias duplicates denied, server prices, unavailable flavor denied, stale cart recovery; no enablement until merchant margin approval | OPEN |
| Sandbox payment/fulfillment/notices | Protected `Real Square Sandbox Certification` workflow at exact head, then app-integrated isolated DB: capture/decline/cancel/refund/replay; exact totals, fulfillment scope, provider notification acceptance/delivery receipts; no real recipient messages | OPEN |
| Public parity | `node scripts/current-commerce-scope-audit.mjs --live`; compare public product identities/prices/claims/checkout flags, retain JSON; separately authenticated merchant readback required | Executed, NOT CERTIFIED |
| Mobile/claims | Existing claims tests + protected browser at exact candidate: catalog, product, cart, disabled/unknown stock, 4/6 bundle rules if enabled, fulfillment and checkout failure paths. Ingredients and flavor text retained, unsupported claims removed, verified testimonials only | OPEN |
| Independent review | Review actual scoped diff against #121 base; independent reviewer + CI on exact head, no unresolved P0/P1 findings | OPEN |

## Release, rollback, monitoring and support

No release in this job. Keep draft stacked on #121 and retain its #120 dependency. Before any approved staging: pin SHA, isolate all providers/data and suppress real notifications. Before production: owner approves reconciled merchant stock, exact runtime ledger, protected sandbox evidence, tested schema/rollback, independent reviewer and concrete deployment. Preserve current `gratog` production deployment and resolve duplicate project behavior. Never auto-merge/promote.

Rollback for this stateless read-path patch: revert its source commit on the isolated candidate, rerun fixture/regression suite, compare unchanged schemas; only a release owner can roll back a deployed version. Do not roll back to permissive checkout while stock is unverified. Full inherited migration rollback additionally needs reverse delta preservation of orders/payments/refunds/holds/notifications; a source revert alone is insufficient.

Monitor inventory read failures, count conflict/invalid/negative/unknown rates by variation/location (no PII), webhook retry age/backlog, failed reconciliation, payment/ledger divergence, duplicate notification receipts and eligible checkout conversion. On any unexplained financial mismatch or oversell, merchant/support owner holds release and reconciles provider evidence; do not auto-correct live inventory. Staff support/runbook ownership and response window must be named before release.

## Cost, credentials and owner decisions

No new spend authorized. Local execution must remain small and sequential; reuse existing authorized CI only. Do not install full toolchains on phone. Sandbox workflow availability is not evidence that protected credentials exist.

Required checklist for owner/protected executor: correct Square merchant/location; production INVENTORY_READ + ITEMS_READ scoped token use (no raw disclosure); exact webhook URL/signature subscription; separate sandbox app/location/token and disposable authoritative DB; notification sandbox/approved test recipient; fresh physical recount and approved recipes; unique item/variation mapping and menu/channel baseline; explicit ledger decision and migration/recovery proof; approved bundle margins and fulfillment capacity; support/rollback owner; exact release authority. Real-money tests and all live inventory/menu/availability writes require separate explicit authorization and are outside this contract.

## Verified upstream references

Checked 2026-12-05: [inventory count read API](https://developer.squareup.com/reference/square/inventory-api/batch-retrieve-inventory-counts), [InventoryCount schema](https://developer.squareup.com/reference/square/objects/InventoryCount), [batched event payload](https://developer.squareup.com/reference/square/webhooks/inventory.count.updated), [HMAC validation](https://developer.squareup.com/docs/webhooks/step3validate), [retries and unordered delivery](https://developer.squareup.com/docs/webhooks/overview). Pin existing application API version; an API upgrade is a separate change. Provider docs establish formats, not this app's runtime correctness.

## Business continuation increment — 2026-12-05 (before implementation)

Recovery confirmed: HEAD `7b6a902e687e4bfda527c8ca138f4d065208517a`; only untracked `test-results/` exists and is preserved. GitHub main remains `a9353bf21d6ea68f5456e7ca7977cb7ec50fe88a`, #121 remains `ac8827f4b5a5f573d6557f06d5c401c269d79a68`, #110 is merged. No newer overlap changes the stacked target. Reuse prior public audit; do not replay private session logs.

Next bounded increment: stop `syncInventoryWithCatalog` from writing any previously read stock balance or restoring previously read verification. Existing-row updates preserve balance/history and only invalidate verification when the catalog identity changes or an archived row is reactivated. Compare-and-set the previously observed Square ID, variation IDs and active state; an intervening identity change must yield a retryable error rather than silently apply stale metadata. New-row defaults are insert-only, including metadata, so an insertion between discovery and write cannot overwrite that row; a matched insert attempt also requires a fresh retry. No new schema, index, dependency, provider call or payment/reservation integration.

Tradeoff: keep ordinary Mongo update operators and existing bulk operations instead of a new aggregation expression interpreter or storage migration. Existing-row and insert-only operations use separate bulk writes so matched counts detect every missed compare-and-set. A conflict or partial bulk failure requires a fresh full sync retry; no success event is emitted on failure. This is not a multi-document transaction. Duplicate product records/first-insert races still require a verified unique productId index and audited migration; verifier/webhook writers also need identity-aware coordination. Do not broaden this patch into a ledger replacement.

Additional acceptance (thresholds, not passes):
- `node --test tests/release/catalog-sync-boundaries.node.mjs`: reproduce a debit and a webhook invalidation between find and write; preserve their results; changed IDs invalidate without restoring stock; simultaneous identity change fails; new-row insertion race preserves its balance/evidence; replay cannot replenish; pruning is opt-in and preserves history; persistence failure propagates without success receipt.
- The same suite characterizes the current payment boundary: aggregated duplicate cart quantities cannot exceed the observed balance, missing/stale/inactive/unverified rows deny payment, but two read admissions can both accept the last unit. This latter observed limitation is a release blocker, not a no-oversell pass. Paid-order replay fixture covers sequential receipt dedup only.
- Existing 20 dependency-free readback/merchant assertions remain passing. Update existing Vitest reconciliation expectations for insert-only fields; full Vitest/typecheck/build stays a Linux CI gate.
- `git diff --check`; inspect actual diff separately after implementation. No additional agent is authorized, so independent reviewer approval remains OPEN; do not rename an implementer review as independent approval.
- Integration gate: on disposable Mongo with a confirmed unique productId index, rerun the same fixture contract against the real driver, exercise concurrent writers and injected persistence failure; verify exact matchedCount and compare-and-set semantics. No local Mongo runtime is installed; mocks cannot certify this gate. The existing release-gate job now provides a disposable Mongo 7.0 service and runs `CATALOG_SYNC_TEST_MONGO_URI=mongodb://127.0.0.1:27017 node --test tests/release/catalog-sync-boundaries.node.mjs`; the helper rejects remote/credentialed URIs and only drops its uniquely named test database. Replica-set transactions for the inherited reservation paths remain a separate gate.

Rollback: source revert of this increment only, on an isolated candidate; no data migration or reverse inventory adjustment. Restoring old catalog sync would restore its stale-write bug, so do not deploy that rollback with sync enabled. Existing production settings and `test-results/` remain unchanged. Release, cost, credential and commercial requirements above continue to apply.

MongoDB upstream semantics checked for this design: [single-document atomicity and expected-current-value filters](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/). Real deployment version/index/topology and application runtime proof remain required.

Diff challenge identified one necessary admission guard: preserving an existing balance also preserves malformed legacy balances that the old sync normalized to null. `checkInventoryForPayment` must require a numeric safe whole balance, without coercing strings/booleans. Add fractional/string/unsafe-count denial fixtures before this guard change; do not alter order quantities, prices or payment execution. Real-Mongo integration is isolated single-document evidence, not transaction/no-oversell certification.
