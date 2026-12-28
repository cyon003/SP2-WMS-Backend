# Stock adjustment and approval API

Use the existing authenticated Express server. The base path is `/api/inventory/adjustments`. All seven routes require a bearer token and `adjustments.read`. Only Administrator and Supervisor can use this workflow. Either may request a correction. A different authorized user must review it. Sellers, Warehouse Staff and Office Staff have no access. These roles have no per-warehouse assignment model for adjustments. Administrator and Supervisor operate across warehouses.

| Method and relative path | Additional permission | Response |
|---|---|---|
| POST / | adjustments.request | 201 pending request |
| GET / | None | 200 page of current revisions |
| GET /:id | None | 200 detail including chronological history |
| PATCH /:id | adjustments.request | 200 new revision, requester only |
| POST /:id/cancel | adjustments.request | 200 cancelled, requester only |
| POST /:id/approve | adjustments.approve and inventory.adjust | 200 approved, includes movement ID |
| POST /:id/reject | adjustments.reject | 200 rejected, no movement |

All writes require JSON and an Idempotency-Key of 8–100 characters. Generate a distinct UUID per action. Retry with the same actor, key and payload to receive the original response. Fetch the detail again for current status. A reused key with different input returns 409.

## Postman walkthrough

Use an isolated server for write testing. Set baseUrl to http://localhost:5050 when running locally and use separate private bearer tokens for the requester and reviewer. Keep credentials out of exported collections. Use GET {{baseUrl}}/api/inventory?sku=YOUR-SKU to find a balanceId in rows[].lots[]. Select the correct lot and location. Only existing balances are supported, including those at zero.

1. POST {{baseUrl}}/api/inventory/adjustments with the requester token and a fresh key.

```json
{"balanceId":42,"direction":"OUT","quantity":2,"reason":"Cycle count discrepancy","remarks":"Second count confirmed"}
```

Example response

```json
{
  "id":81,"status":"PENDING","requestedById":4,"requestedAt":"2026-12-28T04:00:00.000Z",
  "reviewedById":null,"reviewedAt":null,"revision":912,"decision":null,
  "adjustment":{"balanceId":42,"productId":7,"sku":"A7","ownerId":2,"warehouseId":1,
    "zoneId":3,"locationId":9,"locationCode":"B09","lotId":15,"lotNumber":"A1",
    "expiryDate":"2027-02-28","onHand":10,"direction":"OUT","quantity":2,
    "reason":"Cycle count discrepancy","remarks":"Second count confirmed"}
}
```

2. GET {{baseUrl}}/api/inventory/adjustments?status=PENDING&search=count&sort=requestedAt&direction=desc&page=1&pageSize=25. The page contains total, page, pageSize and rows. Search matches the current request reason case-insensitively. Optional filters include balanceId and requestedById. Status accepts PENDING, APPROVED, REJECTED or CANCELLED. Sort by requestedAt (default), status or id. Direction defaults to desc. Page starts at 1 and is capped at 100000. Page size defaults to 25 and is capped at 100.
3. Optionally PATCH {{baseUrl}}/api/inventory/adjustments/81 as requester. Use the current revision plus at least one of direction, quantity, reason or remarks. An edit refreshes the balance snapshot and returns a new revision. Cancel and recreate to switch balances.

```json
{"revision":912,"quantity":1,"reason":"Recount corrected the discrepancy"}
```

4. GET {{baseUrl}}/api/inventory/adjustments/81 as reviewer. Review the latest adjustment and history. Use the returned revision, never an automatically substituted revision after a conflict.
5. POST {{baseUrl}}/api/inventory/adjustments/81/approve with a new key as reviewer. For rejection use /reject instead, or /cancel as requester. All three require the current revision and a reason.

```json
{"revision":913,"reason":"Verified against the count sheet"}
```

Example approval response excerpt

```json
{"id":81,"status":"APPROVED","reviewedById":2,"reviewedAt":"2026-12-28T04:10:00.000Z",
 "decision":{"revision":913,"reason":"Verified against the count sheet","movementId":106}}
```

6. Verify GET {{baseUrl}}/api/inventory/42 and GET {{baseUrl}}/api/inventory/movements/106 with the appropriate inventory permissions. In this example nine units remain. Cancellation records its actor and timestamp in history, leaving reviewer fields null.

## Validation and inventory rules

- Positive integer IDs and quantities up to 2147483647. Direction IN adds and OUT subtracts. Reason and optional remarks accept trimmed, nonempty text up to 2000 characters without control characters. Search accepts 100 characters. Unknown fields are rejected.
- Identity, lot, seller, warehouse, product, bin, dates, status and actors come from the server. Only one pending request per balance. Pending requests do not reserve stock or bin capacity.
- Approval checks the latest revision, unchanged physical count and target identity, active owner, product and hierarchy, lot requirements, capacity including assigned putaway and current allocations. OUT cannot consume reservations. IN cannot add expired units. OUT can correct an expired physical count without changing dates or initiating disposal. FEFO and Bangkok eligibility are unchanged.
- Approval creates one ADJUSTMENT_IN or ADJUSTMENT_OUT movement referencing approval_requests and the request ID. Internal notes stay on the request and audit. Rejection and cancellation preserve history without moving stock. Closed requests cannot be edited or reopened.
- Errors use the following envelope. Expect 400 for malformed JSON, 401 for missing or invalid authentication, 403 for denied access or self-review, 404 for unknown balance or request, 422 for validation or inactive data, 409 for duplicate, stale, terminal, capacity, expiry or insufficient-stock conflicts. Refresh and verify the physical count before submitting an edit after a conflict.

```json
{"error":{"code":"INSUFFICIENT_STOCK","message":"Insufficient unallocated stock"}}
```

## Permission setup

After npm run build, use `node scripts/grant-orders.mjs --adjustments` to preview the proposed grants. Existing roles do not automatically receive them. Only with explicit authorization, append `--apply` to add the four adjustment permissions to Administrator and Supervisor. The script does not change user-role links or grant the existing inventory.adjust permission. No development grants were applied for this issue.
