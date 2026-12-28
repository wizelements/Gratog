# Turso commerce storage

The application uses one libSQL binding per environment. The production binding uses TURSO_DATABASE_URL and TURSO_AUTH_TOKEN on Vercel. Isolated previews require the approved staging binding and Square sandbox. Never copy production secrets to previews or test jobs.

The shared commerce store persists JSON records and date metadata in tog_records. The primary key is the collection name and record ID. Dedicated inquiry, contact, menu and administrator tables keep their existing schemas. The optional Python service uses separate kds_ tables.

## Before promotion

1. Check a backup and restore on an isolated target. Schema creation does not import historical records. A successful health check shows connectivity only.
2. Reconcile record IDs, counts, prices, historical orders, inventory, reservations, customer entitlements and payment references against authorized source exports and Square. Treat unavailable data as unknown. Keep paid ordering closed while these checks are outstanding.
3. Review the index plan with `node scripts/setup-database-indexes.js`. The explicit `--execute` mode modifies the configured database, including cleanup of expired rows. Run duplicate checks and test that plan on a restored copy first.
4. Exercise concurrent orders, retries, staff fulfillment, webhook replay, refunds and stock reconciliation on the same candidate revision. Check remote latency and memory with realistic data volumes. Filters without a direct SQL predicate read a collection into memory. Retention triggers run on insert, so quiet tables need scheduled expiry maintenance.
5. Verify restoration and reconciliation of writes made since the backup before authorizing cutover. Never switch back to a previous data source automatically.

## Local verification

Run `npx vitest run` and `npx vitest run --config vitest.db.config.ts`. The second suite uses fresh disposable libSQL databases. Hosted first-party HTTP checks also run the rendered storefront against disposable records.
