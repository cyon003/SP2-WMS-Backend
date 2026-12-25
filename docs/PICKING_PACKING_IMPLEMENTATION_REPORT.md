# Issue 44 implementation review

On 26 December 2026 branch 44-picking-packing-functions started clean at 1785612, the merge of PR 52 for Issue 43. All 103 existing checks passed before edits. Docker Desktop was initially unavailable. Starting it and the existing containers restored connectivity before the baseline.

## Findings and decisions

The schema already had PickTask, PickTaskItem, PackingSession, PackingItem and Parcel, with no execution routes. Order preparation already checks allocations and stops at READY_FOR_PICKING. Cancellation blocks downstream activity. Stage 3 already authenticates inside serialized transactions, records idempotency keys and audit events, checks product scans and treats allocated units as unavailable. The new service extends the order service and shares those controls. Existing order, Master Data, receiving, inventory and shipping relationships are unchanged.

The [API guide](PICKING_PACKING_API.md) lists all 15 method/path combinations, roles, Postman examples, response shapes, state transitions and integration steps for Khaimuk, Android and Meili. The implementation uses one task and one packing session per order. Managers assign both. Only assigned warehouse workers perform physical confirmations. A second task or session is refused. Shortage review reopens counting without changing required units. Unresolved shortages remain blocked. No picking or packing operation changes physical balances, reservations or movement history.

There is no direct pick-line allocation column or parcel contents table. PICK_CREATED stores the exact pick item to allocation mapping and PARCEL_PREPARED stores each parcel's order item quantities in the existing append-only audit table. Both writes are atomic with their parent operations. Missing pick mappings fail closed. These events must be retained for the life of the records. The links lack database foreign keys and are less suited to bulk reporting. Review dedicated relational links before introducing audit archival. Packing verification and parcel contents are by order item, with lot provenance retained at pick level. Splitting a product across parcels does not establish per-parcel lot attribution. No schema or transition change was needed.

The database parcel ID is the package identifier. No dimensions column exists. The weight unit and final dispatch policy require team confirmation. Shipping must reuse closed parcels. No direct contact with Meili was made. The handoff is documented. Future dispatch needs a reviewed outbound ledger type and single inventory consumption transaction. Warehouse membership, shortage write-offs, reassignment after starting, tracking, dispatch and courier execution remain outside this issue.

## Permission rollout

Existing development roles lack all proposed order grants (Admin 6, Supervisor 4, Office Staff 3, Seller 1) and fulfillment grants (Admin 7, Supervisor 5, Warehouse Staff 4). The existing seed preserves configured roles. No grants were applied to development. Fresh catalogs include the new permissions. Administrator retains all catalog permissions but physical execution also requires the Warehouse Staff role and assignment.

After building, preview both sets against the intended environment.

~~~sh
node scripts/grant-orders.mjs
node scripts/grant-orders.mjs --fulfillment
~~~

For a reviewed target requiring both sets, the following commands add missing catalog rows and links without replacing existing role assignments. Applying the fulfillment option alone leaves the order grants unchanged.

~~~sh
node scripts/grant-orders.mjs --apply
node scripts/grant-orders.mjs --fulfillment --apply
~~~

## Verification

Ran these suites sequentially with the existing isolated server. Baseline excluded the new suite. After implementation the first four fulfillment cases and all regressions passed. The expanded five-case suite then passed separately. No test assertions were weakened. The pre-existing pg concurrent-query deprecation warning remains.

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
npm run test:fulfillment
npx --no-install prisma validate
npx --no-install prisma migrate status
npx --no-install prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
git diff --check
~~~

| Suite | Passed |
|---|---:|
| Core and unit | 9 |
| Authentication | 26 |
| Master Data | 18 |
| Stage 3 | 13 |
| Receiving | 17 |
| Foundation and migration | 4 |
| Inventory | 8 |
| Orders | 8 |
| Picking and packing | 5 |
| Total | 108 |

Live integration used authenticated Express listeners and real isolated PostgreSQL. The fulfillment grant script was applied twice there. No independent shipping execution suite exists. Strict TypeScript production build and Prisma validation passed. Eight applied migrations are current and drift is zero. No regeneration or dependency changes. Read-only repeatable snapshots before and after testing compared sorted SHA-256 fingerprints of JSONB row contents across all 36 application tables plus migration metadata. All 357 application records and migration metadata matched.

| Acceptance area | Evidence |
|---|---|
| Picking and access | Ready-order gate, duplicate task rejection, assigned reads, anonymous and wrong-role denials, seller isolation |
| Scan integrity | Wrong bin, product, lot, invalid quantities, retry keys, repeated physical scans, competing final increments |
| Exceptions | Missing count recorded, incomplete completion blocked before and after supervisor review |
| Packing and parcels | Multiple products, two lots in one bin, excess checks, partial manifest rejection, split parcels and one concurrent close |
| Inventory | Ten physical, eight allocated and two available after packing, all allocations active, original three movements preserved |
| Atomicity | Injected final audit failure rolled back parcels, session and order status |
| Integration | Existing suites passed. Client and shipping contract delivered. Development use requires grant synchronization |

## Files and Git state

Added src/fulfillment/http.ts, src/fulfillment/service.ts, tests/fulfillment.integration.mjs, docs/PICKING_PACKING_API.md and this report. Modified src/app.ts, src/auth/catalog.ts, src/auth/stage3.ts, src/stage3/service.ts, scripts/grant-orders.mjs, package.json and docs/BACKEND_PROGRESS.md. Only the backend issue branch was edited. Changes remain unstaged, uncommitted and unpushed.

## Final architectural and security review — 26 December 2026

**Recommendation:** suitable for a reviewed MVP merge once the team accepts the permanent audit retention dependency and order-line parcel granularity. Do not enable production dispatch solely from this implementation. No schema change or development grant change was made.

### Storage and integrity

| Consideration | Current event records | Dedicated relational records |
|---|---|---|
| Identity | PICK_CREATED binds pick item IDs to allocation IDs. PARCEL_PREPARED binds parcel IDs to order lines and quantities. | A unique allocation FK on the pick line and parcel-content rows linked to parcels and order items can enforce existence and uniqueness. |
| Consistency | The same transaction commits events and business rows. The audit trigger refuses updates and deletes. JSON has no FK, quantity check or uniqueness guarantee. | Checks can enforce positive quantities. Total coverage, seller identity and conservation across rows still require transactional checks. |
| Reads | The existing (tableName, recordId) index supports individual events. Parcel lookup batches IDs. Maps avoid repeated array searches. Detail reads still parse JSON and load full event history. | Indexed joins enable reverse lookup, recall reports and aggregation without parsing every event. |
| Retention | Operational reads depend on audit availability, backup and restore completeness. Archival can break fulfillment. | Operational rows can have separate retention and access rules. Audit remains an independent history. |
| Transition cost | No migration or generated client change. | Requires an approved migration, verified backfill and exception handling for unmappable historical data. |

Earlier reads selected the first matching event. The review changed them to reject ambiguous mappings. Pick confirmation verifies complete allocation coverage, line identity, bin, lot and reserved quantities. Parcel retrieval now checks product ownership, each line against the order, and exact quantity totals across all manifests. Ready orders with missing, malformed, duplicate or incomplete manifests fail with 409. Legacy records with no manifests outside readiness may still return null contents. Operational event retention must include the original JSON, IDs and associated business records. Failures require investigation, never guessed associations.

The current approach is adequate for single-order MVP reads. It is weaker for sustained high-volume dispatch, audit archival and recalls. No load benchmark was run. Each confirmation revalidates the order under a shared transaction lock. Large orders and long histories may increase contention. Before scaling, prefer dedicated allocation links and parcel lines, with an allocation or lot link if per-parcel traceability is required. No migration is proposed for automatic application.

### Security and operational findings

- A pick shortage records the outstanding count and reason, blocks further scans and completion, and permits an independent supervisor or administrator to reopen counting. No review can waive outstanding quantities, release reservations or correct stock. The reason is in task history. Reassignment after start and permanent shortage resolution are pending decisions.
- Assigned staff can access only their own work. Managers control generation and assignment. Assignment validates an active Warehouse Staff role. An assignee missing the work grant cannot perform scans until permissions are synchronized. Seller parcel reads are scoped to ownership. A populated foreign order returns 404. Full role grants remain listed above.
- The sync script takes the existing security lock, inserts missing permission keys and links, and never replaces user-role assignments. Unknown options now fail before writing. Repeating sync can restore deliberately revoked default grants. Review customized roles before running it. Preview lists proposed defaults, not a database diff.
- The isolated tests cover identical-key retries, fresh-key increments, competing pick increments, concurrent packing session creation and close, foreign packing lines, seller denial, wrong products and locations, repeated grant application and late audit failure. Additional coverage would be useful for concurrent assignment versus start, simultaneous shortage versus confirmation, independent pick-audit failure, partial permission catalogs and long-history performance. No direct dispatch service exists to test.
- The stock example retained ten physical, eight allocated and two available, with only the original three receiving and putaway movements. Neither phase consumes stock. Warehouse bins still identify reservation sources, not the live position of picked units.
- Meili should reuse CLOSED parcels, verify the completed packing session, READY_FOR_SHIPPING order and complete manifests, and refuse missing data. Shipping must coordinate one idempotent dispatch transaction with allocation consumption, reserved and on-hand decrements and an append-only ledger entry. Existing SQL lacks an outbound movement type. Partial parcel dispatch and precise lot attribution across parcels remain unresolved. The documented contract has not been tested against a shipping implementation or confirmed by Meili.

### Final regression results

The review supersedes the initial 108-check total above. All 111 distinct checks passed across sequential runs (103 existing plus eight fulfillment cases). The authentication search assertion at tests/auth.integration.mjs line 896 failed twice with seven and 37 matches before the unchanged suite passed 26/26. The query searches IDs plus name/email substrings. An isolated aggregate query confirmed recent fixture IDs matching six or 36 email strings, consistent with the extra matches. The test remains intermittent on retained fixtures. No unrelated authentication files were edited. The final results were not a single uninterrupted green run.

TypeScript production builds, Prisma validation, status, zero-drift comparison and whitespace checks passed. Repeated before/after fingerprints matched all 357 development records and migration metadata across 37 tables including the migration table. All write tests and grant synchronization used only the isolated database. No existing development grants, migrations or generated client files changed.
