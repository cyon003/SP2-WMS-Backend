# Receiving and Putaway REST APIs

Issue #29 · 10 December 2026 · API prefix `/api`.

These endpoints expose the existing Stage 3 transactional service through the existing session authentication and permission adapter. Master Data, inventory balances/lots, stock movements, audit logs and the request ledger remain shared. There is no new inventory system, schema migration or Prisma Client regeneration.

## Authentication and request safety

Use `Authorization: Bearer <access token>` from the existing login service. Web login uses the configured Origin and `X-SiamHub-Client: web`; Android login uses `X-SiamHub-Client: android` without an Origin. Warehouse Staff remains Android-only. Do not send a user ID, role or seller scope as an authentication substitute.

Every POST/PATCH below requires `Idempotency-Key`, a unique 8–100 character string. Retain the same key and identical payload when retrying a timed-out operation. A successful retry returns the original result without repeating writes; a key reused by another actor, operation or payload returns 409. Different keys do not bypass finalization checks. Keys are global in the existing request ledger. Authentication and current permissions are checked even for replays. Use a new key when changing a provisional quantity snapshot or moving to another operation.

Bodies and query strings reject unknown fields. IDs are positive 32-bit integers; query/path IDs must be decimal strings. POST/PATCH IDs and quantities must be JSON numbers. The existing 16 KB JSON limit and origin/CSRF protections apply. All writes recheck session/permissions inside the transaction; role and assignment rules also apply. No new permissions are granted.

## Endpoints and permissions

| Method | Path | Permission | Result |
| --- | --- | --- | --- |
| POST | `/receipts` | `receiving.create` | 201 receipt with items |
| GET | `/receipts` | `receiving.read` | Paginated receipts with progress |
| GET | `/receipts/:id` | `receiving.read` | Receipt, items, products, lots, approval and tasks, plus progress |
| PATCH | `/receipts/:id` | `receiving.update` | Updated draft with items |
| POST | `/receipts/:id/assign` | `receiving.assign` | Receipt with assigned receiving staff |
| POST | `/receipts/:id/receive` | `receiving.inspect` | Saved provisional item inspection |
| POST | `/receipts/:id/inspect` | `receiving.inspect` | Finalized item inspection |
| POST | `/receipt-items/:id/review` | `receiving.approve` | `{ "itemId": 10, "approve": true }` |
| POST | `/receipts/:id/complete` | `receiving.complete` | Finalized receiving header |
| POST | `/receipts/:id/cancel` | `receiving.cancel` | Cancelled header; history retained |
| GET | `/receipts/:id/product-lookup` | `receiving.read` | Product belonging to the authorized receipt |
| POST | `/putaway-tasks` | `putaway.assign` | 201 task |
| GET | `/putaway-tasks` | `putaway.read` | Paginated tasks with item/product/lot and destination zone/location |
| GET | `/putaway-tasks/:id` | `putaway.read` | Task, receipt item/product/lot, receipt header and destination |
| POST | `/putaway-tasks/:id/assign` | `putaway.assign` | Reassigned task |
| POST | `/putaway-tasks/:id/complete` | `putaway.complete` | Completed task |

All successful operations except creation return 200. Date/time fields use JSON ISO strings; nullable lot IDs are returned as `null`. There are no DELETE endpoints. `/api/receiving` and `/api/putaway` are not aliases.

### Existing role policy

Permission checks and the existing Stage 3 role rules both apply:

- Office Staff creates/edits drafts and cancels eligible receipts. It reads receiving and putaway records.
- Supervisor/Administrator assigns receiving and putaway, reviews discrepancies and can finalize receiving. Supervisor's canonical grant does not include cancellation; Administrator can cancel.
- Assigned Warehouse Staff records inspections, finalizes its receipts and completes its assigned putaway tasks. Reads are limited to assigned receipts/tasks even if a different assignee filter is supplied.
- Sellers can read only their own receipts and receipt-scoped product lookup. Foreign receipt IDs return 404 and a foreign owner filter returns 403. Canonical Seller grants do not include putaway reads or any receiving writes.
- Administrator's broad permission catalog does **not** override the existing domain rule restricting creation/editing to Office Staff or physical inspection/putaway completion to Warehouse Staff. Multi-role behavior remains unchanged. Changing these rules requires a separate team decision.

There is no modeled per-user warehouse membership. Current restrictions are permission, seller ownership and assigned task/receipt, plus validated destination warehouse relationships; no new warehouse membership policy is invented.

## Workflow and quantities

1. Office Staff creates `DRAFT` or `PENDING`. Only `DRAFT` can be edited. PATCH accepts the complete draft representation, not arbitrary column updates; owner, warehouse and reference remain immutable. Existing draft lines are replaced by the established service until published as `PENDING`.
2. Supervisor/Administrator assigns an active Warehouse Staff user: `PENDING → ASSIGNED`.
3. Assigned staff submits provisional cumulative quantities to `/receive`: `ASSIGNED → RECEIVING`. Received must always equal accepted + damaged + rejected, and cumulative received cannot decrease. These are snapshots, not increments.
4. `/inspect` finalizes one item. All items must be final before receiving can complete. A shortage, overage, damaged/rejected quantity, non-good condition or expiry creates a discrepancy approval and `AWAITING_APPROVAL`. The requester cannot approve their own discrepancy. A supervisor approves or rejects with a reason. Rejection moves the item's accepted quantity into rejected quantity.
5. `/complete` requires every inspection and review to be finished. It records RECEIVING movements but **does not increase inventory balances**. Positive accepted quantity leads to `READY_FOR_PUTAWAY`; no accepted stock leads directly to `COMPLETED`.
6. Supervisor/Administrator creates one or more tasks for accepted stock, selecting active destinations in the same warehouse and active Warehouse Staff. The receipt becomes `PUTAWAY_IN_PROGRESS`. Planned quantities cannot exceed accepted stock; location capacity includes existing stock and other task reservations.
7. Assigned staff scans product and location and completes each task in full. Inventory balance increase, PUTAWAY movement, task completion, audit and idempotency result commit atomically. The receipt becomes `COMPLETED` once all accepted stock is stored. Partial putaway is represented by multiple tasks, potentially at different locations, not partial completion of one task.

Cancellation is limited to DRAFT/PENDING/ASSIGNED with no received quantity or final inspection. Completed work cannot be reopened or cancelled. There are no new status enums.

Receipt GET responses include:

```json
{
  "progress": {
    "expected": 500, "received": 500, "accepted": 480,
    "damaged": 15, "rejected": 5, "planned": 480, "stored": 200,
    "awaitingPutaway": 280, "unassignedPutaway": 0
  }
}
```

These are quantity summaries, not permission to skip workflow gates. Provisional accepted quantity is not eligible for task creation until receiving is finalized. `awaitingPutaway = accepted - stored`; `unassignedPutaway = accepted - planned`. An initial balance of 100 stays 100 through inspection and becomes 580 only after all 480 accepted units are successfully stored. Damaged/rejected quantities never enter sellable balances.

## Request examples

Creation (`POST /receipts`):

```json
{
  "ownerId": 1, "warehouseId": 1, "referenceNo": "GRN-2026-001",
  "notes": "Supplier delivery", "draft": false,
  "items": [{ "sku": "SKU-001", "expectedQuantity": 500 }]
}
```

References retain the existing **global** uniqueness constraint. SKU lookup is seller-scoped. Products must be active and belong to the active seller; the warehouse must be active. Expected quantities must be positive integers and duplicate SKUs within a receipt are refused. `referenceNo` is the supported external reference. There is no expected-arrival date column; do not send an unsupported field. PATCH uses the same fields and can set `draft: false` to publish.

Receipt or task assignment:

```json
{ "assignedToId": 4 }
```

Provisional `/receive` or final `/inspect` item submission:

```json
{
  "itemId": 10, "barcode": "885000000001",
  "receivedQuantity": 500, "acceptedQuantity": 480,
  "damagedQuantity": 15, "rejectedQuantity": 5,
  "lotNumber": "LOT-A", "expiryDate": "2027-12-31",
  "condition": "GOOD", "inspectionNotes": "Count checked",
  "damageReason": "Crushed cartons"
}
```

Supply exactly one `barcode` or `sku`. Barcode must match the item; SKU must exactly match that item's seller-owned product. Omit `final`: the route decides it. Explicit `final: false` is accepted only by `/receive`, and `final: true` only by `/inspect`. Quantities are nonnegative integers and must balance. Damage requires a reason. Conditions are GOOD, WRONG_BATCH, EXPIRED, INCORRECT_PRODUCT; non-good or expired stock cannot have accepted quantity.

Tracked products require lot number; expiry-tracked products also require a valid `YYYY-MM-DD` date. Expiry requires a lot number even on an untracked product. Product+lot identifies a single expiry date; it cannot be silently changed. The lot cannot change after receiving begins. The printed expiry date itself is considered expired using Asia/Bangkok's calendar date. One receipt item represents one lot; multiple-lot receipt design remains a separate decision.

Discrepancy review:

```json
{ "approve": true, "reason": "Verified quantities and recorded damage" }
```

Receipt completion/cancellation uses `{}`. Putaway creation:

```json
{ "receiptItemId": 10, "locationId": 3, "assignedToId": 4, "quantity": 480 }
```

Putaway completion (`POST /putaway-tasks/25/complete`):

```json
{
  "productId": 2, "lotId": 8, "barcode": "885000000001",
  "locationCode": "A-01-02", "quantity": 480
}
```

Use `lotId: null` for an untracked item; always provide it. Exactly one barcode or SKU is required. Product, lot, location code and full task quantity must match. `taskId` comes only from the path and is rejected in the body. Active seller/product/warehouse/zone/location and expiry are rechecked before stock increases. Successful same-key replays return the original completed task; a new-key duplicate completion returns 409.

## Queries and response shapes

`GET /receipts` supports `ownerId`, `warehouseId`, `assignedToId`, `status`, `search`, `page`, `pageSize`, `sort`, `direction`. Search matches reference, product SKU or product name case-insensitively. Sort is id (default), createdAt, referenceNo or status; direction defaults to desc. IDs break sort ties. Status must be one of the workflow values listed above, including CANCELLED. Use `status=ASSIGNED` or `status=RECEIVING` to retrieve relevant receiving work.

`GET /putaway-tasks` supports `receiptId`, `warehouseId`, `locationId`, `assignedToId`, `status` (ASSIGNED/COMPLETED), `page`, `pageSize`, `direction`; sort is task ID. `status=ASSIGNED` returns pending tasks. Both lists default to page 1 and pageSize 25; pageSize is at most 100 and page at most 100000.

```json
{ "total": 1, "page": 1, "pageSize": 25, "rows": [{ "id": 25, "status": "ASSIGNED" }] }
```

Rows above are abbreviated. Receipt detail includes current inspection values/notes, lot, approval and putaway tasks. Task detail includes product/lot and the destination zone/location for assigned PDA users without granting broad warehouse-layout access.

`GET /receipts/:id/product-lookup?barcode=...` or `?sku=...` looks up only a product in an authorized receipt. Exactly one query field is required. Other non-list/non-lookup endpoints accept no query parameters.

Audits remain append-only in the existing audit service, including actor and timestamps for create/edit/assignment/inspection/review/finalization/cancellation/task completion. Provisional inspection snapshots are audited; current item values do not replace the audit history. Privileged audit retrieval remains the existing audit API; this issue does not grant sellers or Warehouse Staff access to general security audit logs.

## Errors and concurrency

Errors retain the existing `{ "error": { "code": "...", "message": "..." } }` envelope.

| Status | Meaning |
| --- | --- |
| 401 | Missing, expired/revoked session; inactive account/assignee |
| 403 | Missing permission, forbidden role, wrong task assignee or origin |
| 404 | Missing or out-of-scope receipt/task/lookup product |
| 409 | Invalid transition, duplicate reference, idempotency conflict, quantity/capacity/history conflict |
| 422 | Invalid fields/query/scan/quantities/lot/date or inactive master |
| 413 | Request body exceeds 16 KB |
| 500 | Sanitized unexpected failure; operation rolled back |

All Stage 3 mutations use the existing transaction advisory lock, then the security lock, matching Master Data lock order. The request ledger, audit and inventory updates share one transaction. Database quantity/uniqueness/append-only protections remain intact. Future writers must use the same service/locking conventions; these locks do not make arbitrary direct SQL safe.

## Client integration and limitations

Frontend developers should reuse the authenticated backend request adapter, display current status/progress and server validation messages, retain request keys for retries, and refresh the receipt/task after each operation. Use Master Data seller/product/warehouse/zone/location APIs under existing permissions to populate office/supervisor forms. No frontend changes are included.

Android developers should use Android login/refresh, fetch assigned receipts/tasks, use receipt-scoped lookup, submit cumulative counts, then confirm destination codes against assigned task details. Warehouse Staff currently lacks broad Master Data read grants; no permission expansion is needed for this scoped workflow. No Android code, external API, Excel import or outbound API is included.

Pending policy/model decisions: administrator operational overrides; edits to non-draft pending receipts; expected arrival dates; seller-scoped instead of global receipt references; multiple lots per receipt item; partial completion/replanning of an existing task; quarantine/disposal processes for damaged/rejected goods; per-user warehouse membership. Expired accepted stock is blocked, not silently reclassified or reopened. Current conservative policies remain in place.

## Verification

No migration is needed. All eight existing migrations and generated Prisma Client files remain unchanged. Do not reset a development database to test these APIs.

Use the guarded isolated test server at port 55438 and run suites **sequentially**:

```sh
npm test
STAGE3_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npm run test:receiving
STAGE3_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npm run test:auth
STAGE3_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npm run test:master-data
STAGE3_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npm run test:stage3
FOUNDATION_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npm run test:foundation
npx --no-install prisma validate
npx --no-install prisma migrate status
npx --no-install prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
git diff --check
```

The repository has no configured lint command. TypeScript strict compilation is part of the production build. Test fixture credentials are isolated test data, not development account passwords.
