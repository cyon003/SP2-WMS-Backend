# Inventory Management implementation review

Branch `inventory-management-rest-apis-Cyon` started clean at `8034f64`, matching the local origin/main reference. The baseline passed all 85 checks before edits. The [API guide](INVENTORY_MANAGEMENT_API.md) covers all ten operations, Postman examples, permissions, client integration, quantity definitions and validation.

## Audit and changes

Stage 3 already computed availability, inspected quantities and expiry, serialized mutations and recorded movements, audits and retry results. The trusted session adapter already mapped TRANSFER to inventory.transfer. Master Data supplies product ownership and warehouse lifecycle flags. The schema links StockAllocation to balances but this checkout has no active outbound allocation, picking, packing or shipping service to exercise. The balance counter remains authoritative. SQL protects nonnegative quantities, lot identity, nullable-lot uniqueness and append-only movement reconciliation. Current movement constraints exclude outbound and allocation events. No additional types were invented.

- Added `src/stage3/inventory-http.ts` and mounted it in `src/app.ts`. Static resources precede balance details. No generic write, adjustment or ledger mutation routes were added.
- Extended `src/stage3/service.ts` and `validation.ts` for seller-scoped product/balance details, grouped totals, lots, expiry and history filters. Transfers validate the active source and destination, same warehouse and active product/owner before the existing transaction moves stock. No changes to auth roles or ownership.
- Added `tests/inventory.integration.mjs` and `tests/inventory.test.mjs`. Extracted the existing receiving setup into `tests/warehouse-fixture.mjs` for use by both integration suites. Updated `tests/receiving.integration.mjs`, `tests/health.test.mjs` and added test:inventory in `package.json`. The former unimplemented inventory route checks now verify authentication.
- Added this report and the API guide and updated BACKEND_PROGRESS.md. No database transition changes, dependencies, generated files, frontend or Android edits.

## Verification

The following commands were executed sequentially. The baseline used the existing suites before the inventory tests were added. Each npm test script runs the production TypeScript build. No lint script is configured.

~~~sh
docker start siamhub-main-foundation-pg-20261205
export STAGE3_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3
export FOUNDATION_DATABASE_URL=$STAGE3_DATABASE_URL
npm run build
npm test
npm run test:auth
npm run test:master-data
npm run test:stage3
npm run test:receiving
npm run test:foundation
npm run test:inventory
npx --no-install prisma validate
npx --no-install prisma migrate status
npx --no-install prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
git diff --check
~~~

| Final suite | Passed |
|---|---:|
| Core, health and unit | 9 |
| Authentication and authorization | 26 |
| Master Data | 18 |
| Stage 3 | 13 |
| Receiving and Putaway | 17 |
| Migration and transfer | 4 |
| Inventory HTTP integration | 8 |
| Total | 95 |

Live verification used real local HTTP listeners, authenticated sessions and isolated PostgreSQL. Development inventory received no writes. A stale health assertion expecting 404 on a protected path initially failed. The updated suite verifies 401 for inventory lists and retains 404 checks for unimplemented aliases. The existing pg concurrent-query deprecation warning remains.

| Acceptance area | Evidence |
|---|---|
| Retrieval, filters and summaries | Seller, product, barcode, warehouse, zone, location and lot queries agree. All four grouping modes tested. Date windows and pagination verified. |
| Availability and receiving | Ten received, one damaged and one rejected leave eight accepted. Six stored and two allocated leave four available and two awaiting putaway. Duplicate putaway retry does not add stock. Reservation fixture sets only the isolated allocated counter. |
| Ledger integrity | Receiving and putaway returned chronologically with references. Direct HTTP edits and deletes refused. Existing SQL regression covers immutable ledger and balance consistency. |
| Transfer safety | Same-key retries replay once. Competing transfers permit only one remaining debit. Six stored units remain six across two bins, two reserved stay protected and lot identity survives. Injected audit failure leaves original balance, no destination and no transfer movement. |
| Security | Anonymous and Warehouse Staff reads denied. Seller B cannot access Seller A details/history. Office Staff and sellers cannot transfer. Invalid quantities, injected fields, inactive hierarchy and foreign warehouse refused. |
| Preservation | Read-only development check counted 349 records. All eight applied checksums matched disk, schema valid, migration status current and drift zero. No reset, migration, generation or development data mutation. No pre-run row hash comparison was performed. |

The working tree contains only the implementation, tests and documentation above, unstaged on the issue branch. No commit, push or merge. Prisma remains 7.10.1.

## Remaining decisions

Product summaries retain Stage 3 in-memory aggregation across matching products before pagination. Broad searches can be expensive. Lot and movement pagination use PostgreSQL. Warehouse receipt history resolves matching receipt item IDs in a separate query. Benchmark broad reports before large deployments. Damage counts represent historical receiving outcomes. Warehouse Staff inventory permissions, warehouse membership, expiry disposal, adjustment approvals, outbound allocation reconciliation and future movement types require separate decisions. Client applications and external integrations remain outside scope.
