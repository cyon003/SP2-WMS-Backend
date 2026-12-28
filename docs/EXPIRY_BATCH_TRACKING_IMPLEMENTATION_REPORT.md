# Issue 45 verification — 26 December 2026

Branch 45-expiry-dates-batch-tracking at e5fc5c8 includes PR 53. The initial tree was clean and matched local origin/main. Work is uncommitted for review.

## Findings and changes

Receiving already required dates for tracked products and rejected conflicting product/lot dates. Putaway, transfers, inventory, movement history, reservation checks and pick audit mappings already carried batch identity. The planner used balance ID alone. Inventory and outbound logic previously treated all undated records alike.

- src/stage3/validation.ts and service.ts share Bangkok classification, remaining days, required-date protection and grouped physical quantities. Lot details include barcode data.
- src/stage3/inventory-http.ts exposes GET /api/inventory/expiry and /api/inventory/expiry/summary through existing inventory reads. Existing lot, movement and balance routes remain in use.
- src/orders/service.ts shares FEFO between preview and allocation. src/fulfillment/service.ts checks reserved dates again through picking and packing. No additional stock writes.
- package.json registers tests/expiry.integration.mjs. Updated inventory, orders and backend progress documentation. See the [complete endpoint list, Postman requests, frontend and dispatch contract](EXPIRY_BATCH_TRACKING_API.md).

## Verification

Before changes 111 checks passed. Final sequential run passed 117 with no failures. With the existing isolated PostgreSQL fixture on port 55438, set STAGE3_DATABASE_URL to the exact isolated URL guarded by tests/warehouse-fixture.mjs and FOUNDATION_DATABASE_URL to that test URL. Never target development. Run npm run with each script below in order. Scripts include the production build.

| Script | Passed |
|---|---:|
| test:fulfillment | 8 |
| test | 9 |
| test:auth | 26 |
| test:master-data | 18 |
| test:stage3 | 13 |
| test:receiving | 17 |
| test:foundation | 4 |
| test:inventory | 8 |
| test:orders | 8 |
| test:expiry | 6 |

The first focused run passed three of five. Two test setups incorrectly expected allocation details from task start. Fetching task detail fixed both. Added concurrent FEFO coverage and all six passed in both focused and full runs. No intermittent failure observed. The pg driver emitted a concurrent-query deprecation warning. No lint script configured.

Real HTTP fixtures verified Bangkok equality and warning boundaries, tie ordering across bins, shortage rejection, concurrent reservations, required missing dates, foreign seller exclusion, assigned-worker denial and authentication. A 12-unit example retained five reserved and four available with three expired. When expiry intervened before pick or pack confirmation, both returned 409 and retained three physical and three allocated units. Existing suites cover transfer identity, invalid dates, rollback, cancellation and fulfillment.

TypeScript noEmit, npm run build, Prisma validate, migrate status, migrate diff from config datasource to schema with exit-code and git diff --check passed. Eight migrations current, zero drift. Read-only repeatable-read snapshots matched sorted SHA-256 row fingerprints across 357 records in 36 application tables plus migration metadata. No schema, generated client, dependency, development permission or migration changes.

## Review boundary

Core acceptance checks passed. Existing inventory.expiry.read and inventory.read grants are required for monitoring. No new grants or synchronization needed by this issue. Confirm the treatment of legacy missing required dates and optional undated stock priority with the team. Monitoring inherits in-memory product aggregation before pagination. Benchmark large catalogs before deployment. No manufacturing date column, precise split-parcel attribution, post-handoff exception resolution or shipping execution. Future dispatch must revalidate eligibility and consume reservations exactly once. No frontend or live dispatch test was performed.
