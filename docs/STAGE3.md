# Stage 3 — Receiving and inventory, 1 December 2026

> Subsequent maintenance: [CLEANUP_REPORT.md](CLEANUP_REPORT.md). Historical results below describe their original delivery.

## Delivery status and audit

**Internal domain implementation tested; not a fully integrated production feature.** No Stage 3 REST routes are mounted. Authentication, authorization middleware, master-data CRUD and a trusted User-to-ProductOwner relationship are still absent. The frontend continues to use its separate development workspace. Do not construct `Actor` from a client-supplied user ID.

Both repositories were clean at the start. Remote fetch found no newer teammate implementation. Backend base is `integration/stage-1-2-backend` (`a397692`), frontend base `integration/stage-1-2-api` (`d324a77`). Work is on `feature/stage-3-receiving-inventory` in each repository; no main merge or push. Existing Stage 1–2 migration history, Docker services and frontend theme are preserved. See [the historical integration audit](INTEGRATION.md) for the populated legacy User migration failure and original API inventory.

## Schema and ERD compatibility

The six requested models reuse existing integer identifiers and owner/product/warehouse/user relationships:

| Model | Implementation |
| --- | --- |
| GoodsReceipt | Owner, unique reference, staff assignment, status, timestamps, items |
| GoodsReceiptItem | Product, receipt, optional lot, quantities and inspection |
| InventoryLot | Product-specific batch and optional expiry date; unique product/batch |
| InventoryBalance | Product/location/lot, on-hand, allocated, updated timestamp |
| StockMovement | Product/lot, source/destination, quantity, type, reference, user, time |
| PutawayTask | Receipt item, destination, assignee, quantity, status, completion |

PostgreSQL 17 `NULLS NOT DISTINCT` prevents duplicate untracked balances. Composite lot/product foreign keys prevent a balance, receipt item or movement from using another product's lot. Foreign keys restrict deletion of referenced operational data. SQL checks enforce nonnegative stock, allocated <= on-hand, positive movement/task quantities, inspection quantity totals, damage reasons and valid state values. UPDATE/DELETE of movements is rejected. Deferred ledger triggers require each affected balance's on-hand to equal the signed location movement history at commit; changing a balance without matching movements fails.

### Proposed extensions requiring teammate review

These are implemented on the feature branch for isolated testing, **not approved for shared deployment**:

- Receipt warehouse, creator, notes and completion timestamp; `receivedById` represents the current receiving assignee. No additional ReceivingTask table.
- Item expected/accepted/rejected/damaged quantities, final-inspection flag, condition, notes, damage reason and unique ApprovalRequest FK. Missing/excess is derived from expected versus received, not an independent mutable counter.
- Movement lot and reason, plus staging RECEIVING entries without locations.
- Technical `InventoryRequest` table for atomic request-key replay (actor, operation, payload hash, result). This is not a new warehouse business entity.
- Receipt state vocabulary and checks, ledger enforcement, globally unique receipt references and product-specific lot uniqueness.

The existing per-owner SKU uniqueness remains unchanged. The ERD's global SKU/unique owner annotation is still unresolved. No User-to-Owner relationship has been guessed. Physical damaged/quarantined balances, disposal/return transitions and photo storage need an agreed extension. `receivingDamaged` is cumulative finalized receiving damage, **not current damaged stock**. DAMAGE/QUARANTINE movements are not fabricated.

## Business rules

1. Office Staff creates Draft or Pending receipts/imports for an existing owner and warehouse. Each SKU must belong to that owner; duplicate SKUs and nonpositive/fractional quantities are rejected. Draft editing is the only general record update.
2. Supervisor/Admin assigns an active Warehouse Staff user. Only the assigned user submits inspections. Reassignment is audited.
3. Inspections submit **absolute cumulative** counts, not increments. Received = accepted + rejected + damaged. Counts cannot decrease. Barcode must resolve to a receipt product. Tracked products require a lot, and expiry-tracked products require a real calendar date. Existing lot expiry cannot be silently changed.
4. Final inspections with missing/excess, rejection, damage or non-GOOD condition require ApprovalRequest review. Supervisor/Admin cannot approve their own request. Rejected exceptions move accepted units to rejected. Expired, wrong-batch and incorrect-product conditions cannot carry accepted units.
5. Completion requires every inspection final and every exception resolved. Accepted units generate RECEIVING staging movements. They do **not** increase balances. No accepted units means Completed; otherwise Ready for Putaway.
6. Supervisor/Admin creates one or more putaway tasks against remaining accepted quantities. Destination must be in the receiving warehouse. Capacity is interpreted as units (on-hand plus outstanding putaway reservations), not volume/weight. This assumption needs business agreement.
7. Assigned Warehouse Staff completes the exact task quantity with matching product, lot and location code. Partial putaway is represented by multiple tasks, not partial completion of one task. Each completion atomically updates balance, writes PUTAWAY movement/audit and completes the task. Receipt completes after all accepted units are stored.
8. Supervisor/Admin can transfer available stock and adjust with a reason. Outgoing quantity cannot consume allocated units. Incoming adjustments/putaway reject expired lots. Transfers can relocate expired stock, but never make it available.

State paths: `DRAFT -> PENDING -> ASSIGNED -> RECEIVING/AWAITING_APPROVAL -> READY_FOR_PUTAWAY -> PUTAWAY_IN_PROGRESS -> COMPLETED`. Zero accepted units can complete directly after inspection. Draft/Pending/Assigned can cancel only before inspections or quantities exist. Clients cannot set arbitrary status fields. No correction/reopening workflow exists for finalized inspections; stock that expires while awaiting putaway requires a future agreed disposal/reclassification process.

### Quantity, dates and concurrency

On-hand is physical accepted stock already put away plus signed adjustments/transfers. Allocated is held for future outbound integration; Stage 3 does not create allocations. Available is on-hand minus allocated, or zero for an expired lot. Awaiting putaway is finalized accepted quantity minus completed putaway. Zone/bin filters return null staging/damage measures because staging has no bin. Low stock is positive available <= product minimum; zero is OUT. Summaries use filtered products before pagination.

Expiry uses calendar dates in **Asia/Bangkok**. Conservative proposed policy: the printed expiry date itself is already expired. Warning windows are 7, 30 or 90 days. This needs warehouse agreement before deployment. No outbound allocation/FEFO engine is implemented.

All writes use one PostgreSQL transaction and a shared transaction advisory lock. Audit and request replay records commit with the inventory change. Keys are 8–100 characters; replay with the same actor/operation/payload returns the stored JSON result, while conflicting reuse returns 409. Authorization is rechecked before replay. This deliberately coarse lock prioritizes correctness; it serializes all Stage 3 writers and must be load-tested/redesigned before high throughput. Future writers must use the same concurrency protocol. Inventory aggregation currently loads matching products before in-memory filtering/sorting/pagination; optimize SQL aggregation before large production datasets.

## Internal contract and future API mapping

`src/stage3/service.ts` and `validation.ts` are the executable contract. Services reload active users and roles from trusted database records. Default seller scope denies access; the future server must supply `ownerIdsForUser` from verified persistent ownership. Test fixtures supply this callback only for isolation tests. Staff access is global because warehouse membership is not modeled. Role permission rows are not yet wired to an authenticated permission middleware.

| Proposed route | Internal method / readiness |
| --- | --- |
| GET/POST `/api/receiving` | `listReceipts` / `createReceipt` |
| GET/PATCH `/api/receiving/:id` | `getReceipt` / `updateDraft` |
| POST `/api/receiving/import` | `importReceipts` (atomic batch, maximum 2,000 lines) |
| POST `/api/receiving/:id/assign` | `assignReceipt` |
| POST `/api/receiving/:id/receive` | `receive` |
| POST `/api/receiving/:id/complete`, `/cancel` | `completeReceiving`, `cancelReceipt` |
| Discrepancy review route, to agree | `reviewDiscrepancy` |
| GET/POST `/api/putaway` | `listPutaway` / `createPutaway` |
| POST `/api/putaway/:id/assign`, `/complete` | `assignPutaway`, `completePutaway` |
| GET `/api/inventory` | `inventory`; includes summary and location/lot breakdown |
| GET `/api/inventory/movements` | `movements` |
| POST `/api/inventory/transfers`, `/adjustments` | `transfer`, `adjust` |
| Barcode lookup with required receipt context | `resolveBarcode` (scoped to receipt, not a global product leak) |
| Standalone summary/lots/alerts, task detail, workbook routes | Adapters still to implement after contract/auth agreement |

**None of these proposed URLs are active.** Regression tests verify business GET routes still return 404. No production controllers, temporary login, anonymous stock writes or unauthenticated Socket.IO inventory events have been added.

Trusted caller example (not an HTTP handler):

```ts
const service = new Stage3Service(prisma, { ownerIdsForUser: trustedOwnershipLookup });
const receipt = await service.createReceipt(verifiedActor, "receiving-command-001", {
  ownerId: 1, warehouseId: 1, referenceNo: "SUPPLIER-001",
  items: [{ sku: "SKU-001", expectedQuantity: 10 }]
});
// receipt: { id: <integer>, status: "PENDING", items: [...], ... }
await service.receive(assignedVerifiedActor, "inspection-command-001", receipt.id, {
  itemId: receipt.items[0].id, barcode: "PRODUCT-BARCODE",
  receivedQuantity: 10, acceptedQuantity: 9, rejectedQuantity: 0,
  damagedQuantity: 1, damageReason: "Crushed packaging", final: true
});
```

Methods accept numeric IDs (not frontend SKU-like string IDs). Mutating results are stored/replayed as JSON, with timestamp strings at runtime; future DTO adapters must explicitly serialize read results and define transport types. `DomainError` carries `code`, `message`, `status`: validation 422, unauthenticated 401, forbidden 403, scoped not-found 404, state/duplicate/replay conflicts 409. A future controller should map these to an agreed envelope, for example `{error:{code:"VALIDATION",message:"..."}}`, without leaking database errors. Unexpected errors require a generic 500 response.

Inventory filters: owner, warehouse, zone, location, search (name/SKU/barcode), batch, stock status, expiry status, warning days, page/pageSize (max100), sort sku/name/available and asc/desc. Result `{rows,total,page,pageSize,summary}` contains location/lot stock under each row's `lots`. Receipt and movement lists are separately paginated and seller scoped. Android should use the same future verified auth service, request keys, integer IDs, cumulative inspection counts and exact task completion payloads. No PDA web pages were restored.

## Tests and isolated setup

Executed successfully: backend TypeScript build; 7 default HTTP/validation tests; 13 PostgreSQL integration test groups; Prisma schema validation; all four migrations deployed to a new PostgreSQL 17 tmpfs database. Integration tests cover receiving validation/approvals, lot/expiry rules, partial/full putaway, scans/assignees/capacity, duplicate and concurrent commands, rollback, transfers/adjustments, append-only history, NULL-lot uniqueness, ledger consistency, filters/pagination and seller isolation. A pg adapter deprecation warning about concurrent client queries appears; tests pass, but dependency compatibility should be reviewed before a pg major upgrade.

Reproduce only in a fresh disposable database (never point these commands at existing data):

```sh
docker run -d --name siamhub-stage3-test --tmpfs /var/lib/postgresql/data -e POSTGRES_USER=stage3 -e POSTGRES_DB=siamhub_stage3 -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1:55438:5432 postgres:17
# Wait for pg_isready, then from backend:
DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npx prisma migrate deploy
npx prisma generate
npm test
STAGE3_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npm run test:stage3
npx prisma validate
docker stop siamhub-stage3-test
```

Test script refuses any other URL. It inserts uniquely named fixtures without deleting operational history. The old `tests/database-check.mjs` remains a historical Stage 1–2 probe for its separate port/schema expectations; it was not rerun as a Stage 3 test. Original migrations were not rewritten, and no existing database was reset. Before shared deployment: review extensions, back up, resolve populated legacy User upgrade separately, inspect migration SQL and test the full upgrade on a disposable copy. Do not run migrate reset.

## Remaining integration sequence

1. Agree schema extensions, SKU scope, expiry/capacity policies and warehouse permissions.
2. Resolve legacy migration, implement verified authentication and trusted owner membership/master-data APIs.
3. Add DTOs/controllers with validated query coercion, authenticated ownership and generic error handling. Add authorized workbook adapters for receiving/discrepancies/location/movements/batches/damage; current frontend exports cover only local data.
4. Connect frontend services using integer ID adapters; replace local inventory semantics with these transactional server results. Implement putaway monitoring, live lot-level reports and summaries from authorized responses.
5. Add authenticated API/Android contract tests and end-to-end browser tests, then benchmark concurrency/aggregation. Production integration remains blocked until these pass.
