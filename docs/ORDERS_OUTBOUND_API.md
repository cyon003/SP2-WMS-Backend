# Orders and outbound preparation

An outbound queue is a filtered view of orders. Use the same order ID from creation through picking handoff. No picking, packing, shipment, import or physical stock deduction occurs here.

## Access and setup

Set Postman variable `baseUrl` to `http://localhost:5050/api`. Use the existing web login with the configured Origin and X-SiamHub-Client set to web. Keep accessToken private. Select Bearer Token `{{accessToken}}`, raw JSON and Content-Type application/json. Give each POST or PATCH a unique Idempotency-Key of 8–100 characters. Save the key across network retries. A matching replay returns the original result, which may predate subsequent operations. Reusing it for another actor, operation or payload conflicts.

Fresh catalog roles include the following defaults. Existing roles retain their grants. After building, preview with `node scripts/grant-orders.mjs`. For a reviewed target that should use these defaults, `node scripts/grant-orders.mjs --apply` adds the order permissions and missing links transactionally. It does not revoke existing grants. Avoid applying it to customized roles without reviewing the proposed access. This was applied only on isolated PostgreSQL. Existing development accounts may therefore receive 403.

| Method and path relative to baseUrl | Permission | Default roles |
|---|---|---|
| POST /orders | orders.create | Administrator, Office Staff |
| GET /orders | orders.read | Administrator, Supervisor, Office Staff, Seller |
| GET /orders/:id | orders.read | Same readers |
| PATCH /orders/:id | orders.update | Administrator, Office Staff |
| GET /orders/:id/history | orders.read | Same readers |
| GET /orders/:id/allocations | orders.read | Same readers |
| GET /orders/:id/availability?warehouseId=3 | orders.allocate | Administrator, Supervisor |
| POST /orders/:id/allocate | orders.allocate | Administrator, Supervisor |
| POST /orders/:id/prepare | orders.prepare | Administrator, Supervisor |
| POST /orders/:id/cancel | orders.cancel | Administrator, Supervisor |

Warehouse Staff keeps existing assigned-task access. There is no per-user warehouse membership table. Seller scope comes from the authenticated owner. Foreign IDs are hidden, foreign owner filters are forbidden, and seller history and allocations omit staff audit payloads and bin details.

## Postman walkthrough

Use an isolated environment for writes. Select a registered active owner, its active products and a stocked warehouse from Master Data and Inventory. Replace example IDs. Use Office Staff for creation and editing, Supervisor for fulfillment, or Administrator throughout.

~~~http
POST {{baseUrl}}/orders
Idempotency-Key: {{createKey}}

{"ownerId":1,"orderNumber":"SO-2026-0043","items":[{"productId":12,"quantity":5},{"productId":16,"quantity":2}]}
~~~

Example 201 response, abbreviated

~~~json
{"id":43,"ownerId":1,"orderNumber":"SO-2026-0043","status":"PENDING","orderItems":[{"id":81,"productId":12,"quantity":5},{"id":82,"productId":16,"quantity":2}]}
~~~

Save the returned id as orderId. The reference is unique per seller and limited to 100 characters. Send 1–100 distinct products with positive 32-bit integer quantities. PATCH changes quantities or adds lines by product ID. Omitted lines remain unchanged. Seller, reference, tracking fields and status cannot be set through PATCH. Imported orders are protected from manual edits.

~~~http
PATCH {{baseUrl}}/orders/{{orderId}}
Idempotency-Key: {{editKey}}

{"items":[{"productId":12,"quantity":4}]}
~~~

~~~http
GET {{baseUrl}}/orders?status=PENDING&search=SO-&page=1&pageSize=25
GET {{baseUrl}}/orders/{{orderId}}
GET {{baseUrl}}/orders/{{orderId}}/availability?warehouseId=3
~~~

Example availability response for one line

~~~json
{"warehouseId":3,"sufficient":true,"items":[{"productId":12,"remaining":0,"allocations":[{"orderItemId":81,"balanceId":42,"allocatedQuantity":4}]}]}
~~~

Remaining is the unmet quantity. Availability is advisory. Allocation checks the whole order again inside the transaction. A pending order has no warehouse column. The chosen warehouse becomes associated through its balance locations at allocation.

~~~http
POST {{baseUrl}}/orders/{{orderId}}/allocate
Idempotency-Key: {{allocateKey}}

{"warehouseId":3}
~~~

~~~http
GET {{baseUrl}}/orders/{{orderId}}/allocations
GET {{baseUrl}}/orders?warehouseId=3&allocationStatus=ALLOCATED
GET {{baseUrl}}/orders/{{orderId}}/history
~~~

For picking handoff use the following request.

~~~http
POST {{baseUrl}}/orders/{{orderId}}/prepare
Idempotency-Key: {{prepareKey}}

{}
~~~

To test cancellation, use another pending or allocated order before preparation.

~~~http
POST {{baseUrl}}/orders/{{orderId}}/cancel
Idempotency-Key: {{cancelKey}}

{"reason":"Customer cancelled before picking"}
~~~

Creation returns 201. Other successes return 200. State changes return the order header, for example `{"id":43,"status":"READY_FOR_PICKING"}` abbreviated. Detail includes orderItems with product and stockAllocations. Allocation and history reads return arrays. History includes actionType and createdAt, plus userId and newValues for staff. Cancellation reasons belong to the audit record. Avoid personal information in reasons and references.

## Search and workflow

Lists return `{"total":0,"page":1,"pageSize":25,"rows":[]}`. Filter by ownerId, case-insensitive orderNumber substring via search, productId, exact sku, status, warehouseId, allocationStatus (ALLOCATED or RELEASED), from and to (inclusive Bangkok dates YYYY-MM-DD). Product and allocation filters apply to the same line. Warehouse filtering uses allocation history, including releases. Use status=READY_FOR_PICKING for the picking queue. Sort by createdAt (default), orderNumber, status or id. Direction defaults to desc. Page ranges from 1 to 100000 and pageSize from 1 to 100. Unknown inputs fail validation.

- PENDING is the editable manual draft. Allocation changes it to ALLOCATED only if every line is covered. Active seller, products, warehouse, zones and bins are required. FEFO uses earliest eligible expiry first, optional undated stock last and ascending balance ID for ties. The printed day and earlier are excluded in Bangkok, as are missing required dates. See [expiry rules](EXPIRY_BATCH_TRACKING_API.md).
- Only stored balances contribute. Available units equal on-hand minus allocated for eligible balances. Damaged, rejected and unstored units never increase the stored counter. Reserving 150 of 500 with 100 already reserved leaves 500 physical, 250 allocated and 250 available. StockAllocation records explain the counter and are never deducted again.
- Preparation rechecks allocations and eligibility and marks READY_FOR_PICKING. Reservations remain. Cancellation from PENDING or ALLOCATED marks CANCELLED and releases active allocations exactly once. Tracking, picking or packing activity blocks changes. There is no reopening or cancellation after handoff. Expired reservations can be cancelled before handoff.
- OrderItem links each allocation to its product. InventoryBalance supplies lot and location, then zone and warehouse. Reservation changes produce audit history only. Physical movements remain append-only and unchanged.

Errors use `{"error":{"code":"INSUFFICIENT_STOCK","message":"Insufficient eligible stock"}}`. Expect 401 for invalid sessions, 403 for denied access, 404 for hidden/missing IDs, 409 for conflicts or shortages, 422 for invalid input, 413 over 16 KB and sanitized 500 for unexpected failures.

## Integration

Khaimuk can reuse the authenticated request adapter, keep stable retry keys and refresh detail and inventory after writes. Display shortfalls before allocation and handle a later 409. Cyon can generate future pick tasks from READY_FOR_PICKING lines and their allocated balance IDs, locations and lots. Recheck expiry and reservations at execution and serialize with Stage 3 writers. Meili can reuse the authenticated createOrder service for normalized manual-shaped input. Batch attribution, external-system deduplication, recipient fields and requested dates need a future contract. Preserve existing batch, tracking, packing, parcel and handover relationships. Shipping execution remains separate.

See the [implementation report](ORDERS_OUTBOUND_IMPLEMENTATION_REPORT.md) for verification commands and scope.
