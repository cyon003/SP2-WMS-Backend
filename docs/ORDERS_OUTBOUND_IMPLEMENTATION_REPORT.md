# Issue 43 implementation review

Branch `43-orders-outbound-processes` started clean at c98286a, the local origin/main reference and PR 42 merge. No commit, push or merge was made.

## Audit and implementation

The existing schema already links Order, OrderItem, StockAllocation, InventoryBalance and InventoryLot. Order references are seller-unique. PickTask and PackingSession relate to orders, with subsequent parcel and handover models already present. No active order allocation, picking, packing or shipping execution services were found. Master Data already protects referenced products and unfinished orders. Receiving adds physical stock through successful putaway. Inventory reads use quantityAllocated and transfers protect that counter.

The [API contract](ORDERS_OUTBOUND_API.md) lists all ten endpoints, example requests and responses, permissions, status gates, frontend and team integration steps. The outbound queue uses the existing order resource. The service inherits the Stage 3 command transaction, session recheck, ownership scope, advisory locks, idempotency ledger and audit writer. A conditional database increment prevents reserving more than unallocated on-hand stock. Allocation rows, counters, order status, audit and replay result commit together. Release decrements counters and retains RELEASED rows. Physical movement types and on-hand quantities are untouched.

New files include src/orders/service.ts, src/orders/http.ts, scripts/grant-orders.mjs, tests/orders.integration.mjs and both ORDERS_OUTBOUND documents. Modified files include src/app.ts, src/auth/catalog.ts, src/auth/stage3.ts, src/stage3/service.ts, package.json and docs/BACKEND_PROGRESS.md. The Stage 3 changes expose protected members for reuse. No schema, migration, client generation, dependency, frontend or Android changes were required. DATABASE_TRANSITION.md remains applicable.

## Verification on 18 December 2026

The baseline initially hit the pre-existing numeric user search assertion (six matches instead of one). The search includes email substrings and retained fixtures can collide. The unchanged suite passed on rerun. All 95 existing checks passed before implementation. Final sequential runs passed 103 checks.

| Suite | Passed |
|---|---:|
| Core and unit | 9 |
| Authentication | 26 |
| Master Data | 18 |
| Stage 3 | 13 |
| Receiving and putaway | 17 |
| Migration and transfer | 4 |
| Inventory | 8 |
| Orders | 8 |

Commands used for the final run, with an existing isolated PostgreSQL server

~~~sh
docker start siamhub-main-foundation-pg-20261205
export STAGE3_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3
export FOUNDATION_DATABASE_URL=$STAGE3_DATABASE_URL
npm run build
npm run test
npm run test:auth
npm run test:master-data
npm run test:stage3
npm run test:receiving
npm run test:foundation
npm run test:inventory
npm run test:orders
npx --no-install prisma validate
npx --no-install prisma migrate status
npx --no-install prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
git diff --check
~~~

Live HTTP verification ran through Express listeners with real sessions and isolated PostgreSQL. The grants script ran twice there to test repeatability. No development grants were applied. Before the baseline and after testing, read-only repeatable snapshots compared sorted SHA-256 fingerprints of PostgreSQL JSONB rows. All 357 application records across 36 tables and migration metadata matched. All eight migrations remain applied, with zero drift. The isolated server was stopped with its data retained. The existing pg concurrent-query deprecation warning remains.

## Acceptance and decisions for review

- Multi-product creation, editing, reference uniqueness, search and validation passed. Anonymous, unauthorized and foreign seller requests were denied. Seller responses omit internal audit payloads and bin details.
- Two bins supplied eight units from ten. Available fell to two with ten still physical. Cancellation restored ten available and retained release history. Concurrent orders requesting seven each produced one success and one conflict. Same-key retries were safe. Simulated audit failure rolled back reservations, status and ledger entry.
- Staging, damage, expired lots, inactive zones and other warehouses were excluded. Picking activity and handoff blocked cancellation. Preparation retained stock reservations without creating picking tasks. Existing receiving and inventory suites passed. There is no execution suite for future picking, packing or shipping.
- Defaults proposed for review give Office Staff manual creation/editing, Supervisor allocation/preparation/cancellation, Administrator all operations and Seller own-order reads. Warehouse Staff retains assigned-task access. Existing databases require explicit grant rollout as described in the API guide. No per-user warehouse membership exists.
- PENDING serves as draft. Edits add or change quantities without removing lines. Warehouse selection occurs at allocation. The current policy uses stable balance order, full reservation and no cancellation after readiness. Recipient data, fulfillment dates, advanced expiry policy, imported batch creation and downstream execution remain separate decisions.

Git review found only the listed local changes on the issue branch, unstaged and awaiting review.
