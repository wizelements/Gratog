# Square inventory reconciliation — P0 recovery and certification

**Scope:** Taste of Gratitude storefront redesign draft PR #120, layered guarded source fixes in draft PR #121.

**Decision:** NO-GO for enabling first-party live digital checkout from Square inventory until every release gate below has independent receipts. The branch is source-only and does not mutate the merchant catalog, inventory, customers, orders, Square payments, or production environment. Do not merge or promote based on passing unit tests alone.

## Fresh live and physical-host evidence — December 4, 2026

The public production GET-only audit ran at `2026-12-04T16:39:21.303Z` using `scripts/current-commerce-scope-audit.mjs --live` from the Surface Go: **14 PASS / 3 BLOCKED / 2 NOT_PROVEN / 3 NOT_TESTED**; `certified:false`. The website listed zero products currently checkout-ready. Square on-hand states were `negative_on_hand` for Calm Waters, SuppleMint, Kissed by Gods, APG, and Herbal Vibe; Gracious Roots and Passion Guava Pineapple were missing as approved Square feed items. Melon Rita's feed showed four units, but the last merchant physical recount is October 31; no new physical verification has occurred. No Square writes or sales-channel changes were performed.

Actual Surface Go Node smoke test `node --experimental-strip-types --test tests/release/square-merchant-guard.node.mjs` passed **6/6** at source head `9458561408d3dbef45f1681accca83c4e67ac632`. This includes the exact selected-variation live count admission function, which separately requires a fresh Square REST `IN_STOCK` readback before order creation. This is still **not** an atomic hold and cannot alone certify last-unit concurrency.

## 1. Confirmed defects and source corrections

| Risk | Before | Candidate behavior | Live evidence required |
| --- | --- | --- | --- |
| Square count webhook | Read a single `data.object.catalog_object_id/quantity` where Square sends `data.object.inventory_counts[]`; missing quantity became 0 | Parse the array, require valid quantity/variation/location/time, store non-authoritative observations; invalidate checkout stock until fresh provider REST readback | Signed real event, duplicate/replay, stale/out-of-order, multi-SKU and cross-location delivery receipts |
| Variation linkage | An approved product could be turned into an ad-hoc Square order line | Confirm unique internal mapped variation plus **fresh Square variation and parent ITEM** readback; same location, approved price and exact buyer order readback before payment | Square production merchant + location authority, provider item IDs for each current SKU, variations and price/size proof |
| Catalog stock | Catalog aggregate values could seed `currentStock`; an incomplete catalog sync could delete history | Unknown stock defaults to unverified; variation changes revoke verification; explicit missing-SKU prune soft-archives rather than destroys ledger | Fresh merchant physical count, current Square inventory REST IN_STOCK and verified first-party ledger reconciliation |
| Oversell | Website checks stock before external payment but debits after capture | **Not fixed by this PR.** Current checks fail closed on unverified stock but two buyers can race the same last unit | Atomic, durable pre-capture holds with settlement, expiry, idempotent retry and provider recovery on the **authoritative Turso** ledger |

## 2. Trusted identity and inventory proof — no stock writes

1. Confirm the correct live Square merchant/account, production location ID and authorized API permissions using a restricted merchant session. Do not log raw access tokens or any customer information.
2. Use the existing merchant-authenticated **read-only** endpoint `GET /api/admin/square-menu-inventory` as a starting report. Cross-check every record against a fresh Square `ITEM` and `ITEM_VARIATION` readback, item status, sellable location, channel membership, variation size and current price. Do not mistake an item ID for a variation ID.
3. Use Square `POST /v2/inventory/counts/batch-retrieve` in read-only mode for only the authorized location, requested variation IDs and `IN_STOCK` state; paginate fully and include the provider `calculated_at` time. This request **does not** change inventory.
4. Obtain an actual new physical count of finished, sellable stock and record count timestamp, counted-by, storage/market location, damaged/transferred/waste units, and source evidence. **The October 31 `ops/reconciliation/2026-10-31-merchant-bottle-counts.json` is historical context, not authorization.**
5. Produce a per-variation comparison: merchant count vs Square on-hand vs committed and held first-party units, with Square location and freshness. Missing/negative/stale/ambiguous rows remain `UNKNOWN/NOT_ORDERABLE`; never fill with zero or an invented positive amount.
6. **Melon Rita remains under separate issue #111**: a description fix must not add ordering menu membership, price changes or new sales channels. Do not silently archive the two Calm Waters records without historical merchant proof.
7. Store a redacted report (hashes, IDs, dates, differences, readback source and approval) in the issue/PR evidence ledger, then only propose an explicitly approved merchant count correction if truly required. Never let a source code deployment silently rewrite actual Square counts.

## 3. Canonical checkout transaction proof

- Client requests must only reference server-priced stored products and exact approved Square variations; no ad-hoc product line fallback. A Square order must match the local reference ID, correct location, variation IDs, per-line quantities/prices, and final total exactly before any capture.
- A fresh in-location Square stock readback is **not** sufficient by itself to prevent oversells. Reserve the final unit in the authoritative Turso checkout stock ledger through one atomic transaction **before** attempting external capture. Persist a deterministic order/hold identifier and one idempotency key; retries must reuse it.
- On Square `COMPLETED`, settle the existing hold once; on explicit declined/canceled/voided, release once. On ambiguous timeout/network error, leave a fenced hold pending provider status reconciliation rather than releasing or charging a second time. Refunds and stock credits require independent proof and exactly-once references.
- Test at least two simultaneous buyers purchasing one available unit, repeated identical payment webhooks, changed-payload idempotency conflict, crash between reserve/capture, expired hold, refund and recovery; only one may capture the final unit.
- Existing `lib/db-optimized.ts` still opens MongoDB for the old webhook/payment flows. **Production Turso and old Mongo code are not interchangeable.** Do not approve the stock system until the runtime ledger is confirmed on Turso, migrated and independently tested against the actual production wiring.

## 4. Signed webhook-to-first-party ledger proof

- Verify Square HMAC SHA256 using the exact registered notification URL and *raw request bytes* before accepting events. Missing/invalid signature → 401.
- Read every `data.object.inventory_counts[]` entry. Quarantine invalid items; never sum quantities across locations or interpret non-`IN_STOCK` counts as sellable.
- Record event ID, variation, location, state, `calculated_at`, and a receipt, with unique replay semantics. If provider persistence fails, return a retryable failure; do not acknowledge a successful reconciliation.
- Fetch latest provider REST IN_STOCK value for the affected location and variation before publishing any verified stock. Out-of-order webhook counts cannot overwrite later REST evidence.
- Prove the authorized first-party Turso checkout ledger and customer-visible availability read back the same reconciled variation and location, with a bounded verified freshness window. Capture actual Square delivery and after-restart recovery receipts. The current PR only stores observations and invalidates unsafe checkout admission; it does **not** certify this final link.

## 5. Verification commands and release gates

Run from the PR #121 branch (source-only):

```sh
node --experimental-strip-types --test tests/release/square-merchant-guard.node.mjs
npx vitest run tests/square-inventory-count-event.test.ts tests/square-canonical-variation.test.ts tests/square-inventory-reconciliation.test.ts
npx tsc --noEmit
git diff --check
```

Further required: protected, isolated Square Sandbox charge/decline/refund and signed webhook replay with disposable Turso database; exact revision production build; independent browser, mobile Galaxy A16 and Safari checks; provider item/location readback; stock race test; tested rollback; release owner approval. Use the existing Vercel `gratog` project with the restricted branch preview—no second production authority.

**Evidence contract:** Record exact PR head SHA, each test/run ID, Square sandbox payment/order/refund status, webhook receipt/dedup result, Turso ledger readback hash, verified merchant physical count, authenticated Square variation IDs, and before/after inventory quantity. Never call a `READY` preview or a successful test a certified live checkout.

**No-go conditions:** unresolved mismatch, unknown count or location, stale timestamp, missing/duplicate variation, unverified price, ad-hoc line, Mongo dependency in the production path, no atomic reservation, invalid webhook signature, no independently verified provider receipts, or missing rollback. No live buyability increase, including for Melon Rita, without approved reconciliation.
