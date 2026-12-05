# Continuation diff challenge and verification

Status: source increment implemented and locally verified; NOT release-ready or production-certified. This is a separate implementer review pass, NOT independent reviewer approval. The owner prohibited additional agents. Independent human/bot approval remains open.

## Reviewed behavior

- Reviewed actual changes to `lib/custom-inventory.js` and every test/helper/workflow diff against continuation HEAD `7b6a902e687e4bfda527c8ca138f4d065208517a`. Readback fix is retained, not recreated.
- Existing catalog rows never receive a snapshot balance. Same-identity sync does not write verification fields, preserving both concurrent webhook invalidation and newer verified readbacks. Changed identity or reactivation deliberately invalidates verification.
- Existing rows compare `_id`, productId, Square ID, exact variation array and active state. Missing legacy fields use `$exists:false`; missing parent identity now invalidates. Each current row update is atomic according to Mongo's expected-value filter semantics; multi-row sync is not a transaction.
- Split existing/insert-only batches ensure successful upserts cannot hide missed existing-row matches. Both missed matches and an insertion after discovery throw `CATALOG_INVENTORY_CONFLICT_RETRY`. Nothing automatically retries an old snapshot. Caller `lib/square/syncToUnified.js` propagates an error or returns an error object; a future operator/cron retry must run the full sync again.
- Insert-only initialization never copies catalog stock. Partial writes and event-write failures can be retried without replenishing inventory; reconciliation audit events are not globally deduplicated.
- Review found a regression risk from retaining malformed legacy balances. Admission now requires `Number.isSafeInteger` on the stored numeric value, without string/boolean coercion. Added red/green fixtures; quantities/prices/provider payment execution are unchanged.
- Explicit prune still soft-archives, clears verification, preserves balances/history and rejects an empty feed. Stale full-feed/prune overlap is inherited and remains a release gate; this patch does not establish catalog version ordering.
- No schema or index changes, provider writes, stock adjustments, dependency changes, public copy changes or production setting changes. CI adds only a disposable localhost Mongo 7.0 service inside the existing release job. The test helper rejects remote/credentialed URIs, uses unique test DB names and drops only its created database.
- Existing `vercel.json` disables deployment for this branch. The draft targets #121, not main. Main-triggered deployment/provider workflows are not dispatched.

## Evidence and limits

| Command | Exit | Evidence |
|---|---:|---|
| `node --test tests/release/catalog-sync-boundaries.node.mjs` before sync fix | 1 | `catalog-sync-before.txt`: 5 pass, **7 fail**, 12 tests (initial fixture revision) |
| same command after initial sync fix | 0 | `catalog-sync-after.txt`: 12/12 pass; later strengthened with malformed-balance fixtures |
| same command after adding malformed-balance fixture, before admission fix | 1 | `catalog-admission-before.txt`: 11 pass, 1 fail |
| `node --experimental-strip-types --test tests/release/square-inventory-readback.node.mjs tests/release/square-merchant-guard.node.mjs tests/release/catalog-sync-boundaries.node.mjs tests/release/release-automation-fail-closed.test.mjs` | 0 | `continuation-local-tests.txt`: **37/37**, 0 skipped, 1.913s |
| `node --check lib/custom-inventory.js` | 0 | syntax accepted on Node v24.22.1 |
| `git diff --check` | 0 | no whitespace errors |
| `sha256sum -c ../preserved-test-results.sha256` | 0 | original untracked public-audit artifact unchanged |

Failure receipts have trailing whitespace normalized; assertion content is unchanged. Initial staging exposed this whitespace and the first commit attempt lacked a local Git identity; both were corrected using the existing Codex author identity, without global config edits.

Local tests execute the real source with logging stubbed and a small database test double. They establish behavior under explicit interleavings, not Mongo driver atomicity, network durability, Square sandbox payments, live webhook deliveries or production no-oversell. The same 12 behavioral cases are configured against real disposable Mongo in the existing Linux workflow. Linux full regression/typecheck/build and actual Mongo results must be recorded against the committed SHA; unrun/pending checks are not passes.

## Reservation/reconciliation boundaries still blocking release

1. `app/api/payments/route.ts` calls `checkInventoryForPayment` near line 507 and `consumeInventoryForPaidOrder` after payment near line 1177. Fixture proves two readers can both admit one remaining unit, then only one debit succeeds. This is a **known defect characterization**, not a concurrency certification.
2. `reserveMarketItems` has no app/lib caller. Its replica-set transaction helper is not part of the payment route. `inventory-lock.ts` reads available stock/other holds then writes separately; legacy lock endpoints do not establish transactional payment admission. Do not activate checkout by setting a certification flag.
3. Sequential debit replay is tested; concurrent receipt claims, multi-item partial debit, crash before event insertion, unknown-payment recovery, and credit/release exactly-once are unproved. Global webhook claim/observation uniqueness and signature/retry/reorder E2E remain open.
4. Runtime Mongo/Turso authority remains unresolved. `scripts/setup-database-indexes.js` declares `idx_inventory_product` without a unique constraint. Verify actual indexes/duplicates read-only; design migration and rollback before relying on concurrent first-insert uniqueness. No production schema mutation here.
5. Other stock writers need identity-aware verification, versioned source ordering and POS channel coordination. A source-only catalog-sync fix cannot reserve Square POS stock or reconcile physical count drift.
6. Full flow still needs sandbox capture/decline/cancel/refund/replay with isolated DB and test notification recipients, representative canonical variants, distinct 4/6 bundles, fulfillment, mobile/accessibility and actual rendered claims tests. Melon Rita source description/menu/channel membership remains untouched.

## Exact protected follow-up

- Run the existing `tog-verified-release-gate.yml` on the immutable candidate; record real Mongo, all fixtures, TypeScript, full Vitest and build individually. No provider credentials are needed for this job.
- Independently review the complete diff from #121 base; verify draft CI failures rather than relying on inherited green checks.
- Protected read-only executor: correct Square production merchant/location + ITEMS_READ/INVENTORY_READ, fresh physical recount, canonical item/variation/location and menu/channel baseline. Do not publish tokens or use write scopes.
- Protected sandbox executor: distinct Square sandbox app/token/location, disposable authoritative replica-set DB, exact webhook notification URL/signature key, approved notification test recipients. Run existing `real-square-sandbox-certification.yml` at candidate SHA only after validating its environment; then app-integrated concurrency/crash/replay tests. Synthetic workflow values are not usable credentials.
- Before release: settle ledger/index migration and restore/reverse-delta evidence, reservation/unknown-payment protocol, independent review, merchant recipe/margin/fulfillment approvals, support owner, immutable deployment/rollback plan and separate explicit release authority. No live mutation or release is authorized by this checkpoint.

Business result: no customer-facing change or paid order performed. The candidate prevents catalog refresh from restoring previously consumed units under tested interleavings. Successful-order/conversion/gross-margin baselines remain unknown; reconciliation correctness improves in fixtures only. Smallest next paid offer remains a merchant-approved, fixed-scope inventory/checkout recovery for one recounted pickup SKU after safety gates; no price/ROI promise.
