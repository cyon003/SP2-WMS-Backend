# Picking and packing API

Use the same order ID from Issue #43. The warehouse workflow is READY_FOR_PICKING → PICKING → PICKED → PACKING → READY_FOR_SHIPPING. Creating and assigning the task leaves the order ready until start. Completing packing closes parcels in the same transaction. Tracking, dispatch and handover remain separate.

## Postman and roles

Set baseUrl to `http://localhost:5050/api`. Use an isolated server for write tests. Obtain each actor's bearer token through the existing login flow. Web requests use the configured Origin and X-SiamHub-Client web. Android login uses X-SiamHub-Client android without Origin. Set Postman Authorization to Bearer Token with a private variable. Send JSON and one Idempotency-Key of 8–100 characters per POST. Keep the same key and body for a network retry. Generate a fresh key for a new physical scan. A replay returns the original result, which can be older than the current detail.

Managers are Administrator and Supervisor. Workers are active Warehouse Staff assigned to the task or session. Administrator retains the full catalog but physical work requires the worker role and assignment. Office Staff and Sellers use existing order reads only. Seller parcel reads are owner-scoped. There is no user-to-warehouse membership table. The allocation hierarchy determines warehouse scope.

All paths below follow /api. Replace numeric IDs with values returned by the preceding requests.

| Method and path | Permission | Body or result |
|---|---|---|
| POST /picking/tasks | picking.assign | Manager sends {"orderId":43} for an eligible ready order |
| GET /picking/tasks | picking.read | Staff see their assignments, managers see all |
| GET /picking/tasks/:id | picking.read | Items with allocation, lot, location, product, barcodes and history |
| POST /picking/tasks/:id/assign | picking.assign | Manager sends {"assignedToId":4} while PENDING |
| POST /picking/tasks/:id/start | picking.work | Assigned worker sends {} to begin |
| POST /picking/tasks/:id/confirm | picking.work | Increment picked quantity using the scan below |
| POST /picking/tasks/:id/shortage | picking.work | {"itemId":7,"reason":"Bin empty"} pauses the task |
| POST /picking/tasks/:id/review | picking.review | Independent manager sends {"reason":"Recount approved"} |
| POST /picking/tasks/:id/complete | picking.work | {} after all lines are complete |
| POST /packing/sessions | packing.assign | Manager sends {"orderId":43,"assignedToId":4} for a picked order |
| GET /packing/sessions | packing.read | Assigned sessions or manager list |
| GET /packing/sessions/:id | packing.read | Items, current counts, history and parcel headers |
| POST /packing/sessions/:id/confirm | packing.work | Assigned packer scans a packing item |
| POST /packing/sessions/:id/complete | packing.work | Verified parcel manifest below |
| GET /orders/:id/parcels | orders.read | Order reference, status and parcel manifests |

List queries support orderId, assignedToId, status, direction (asc or desc by ID), page (1–100000) and pageSize (1–100, default 25). Worker identity overrides assignee filters. Example GET `{{baseUrl}}/picking/tasks?status=PENDING&pageSize=10`. Response shape is `{"total":1,"page":1,"pageSize":10,"rows":[{"id":5,"status":"PENDING","orderId":43}]}` abbreviated. Detail uses the numeric ID. Other endpoints reject query parameters.

## Scan sequence

After assignment and start, GET the task detail. Match the scanner's value against pickTaskItems[].orderItem.product.barcodes[].barcodeValue or the SKU. Use the exact pick item ID and the scanned locationCode. Read lotNumber from allocation.balance.lot and require a matching physical scan for tracked stock. Omit lotNumber for a null lot. One line represents one original allocation even when multiple lots share a bin. The server rechecks the product, current barcode or SKU, lot, bin and remaining quantity.

~~~http
POST {{baseUrl}}/picking/tasks/5/confirm
Content-Type: application/json
Idempotency-Key: {{scanKey}}

{"itemId":7,"barcode":"885000000001","locationCode":"A-01","lotNumber":"L1","quantity":2}
~~~

Example response excerpt

~~~json
{"id":5,"status":"IN_PROGRESS","pickTaskItems":[{"id":7,"requiredQuantity":5,"pickedQuantity":2,"status":"IN_PROGRESS"}]}
~~~

Report shortage against an incomplete item. The server records required minus picked and the reason, then blocks confirmation and completion in SHORTAGE. Review allows a recount only. The original quantities remain required. Persistent loss needs a separate business decision. No adjustment, release or partial shipment is authorized.

After picking completes and a manager opens the session, use the packing item ID returned in packingItems, distinct from the pick item and order item IDs. Each confirmation uses exactly one SKU or barcode and a positive integer increment. The packing line aggregates the order item's verified picks across lots.

~~~http
POST {{baseUrl}}/packing/sessions/9/confirm
Content-Type: application/json
Idempotency-Key: {{packKey}}

{"itemId":31,"sku":"ABC","quantity":5}
~~~

The response includes checkedQuantity and verificationStatus. All lines must be VERIFIED. Split contents across 1–50 parcels using original orderItemId values, up to 100 lines per parcel. Each quantity must be positive and aggregate counts must exactly cover the verified order. Optional actualWeight is positive with at most two decimal places. Use the team's existing weight unit. Dimensions are unsupported.

~~~http
POST {{baseUrl}}/packing/sessions/9/complete
Content-Type: application/json
Idempotency-Key: {{closeKey}}

{"parcels":[{"actualWeight":1.25,"contents":[{"orderItemId":81,"quantity":3}]},{"contents":[{"orderItemId":81,"quantity":2}]}]}
~~~

Creation returns 201 and other successes 200. Refresh details for current state. Errors follow `{"error":{"code":"INVALID_STATE","message":"Incomplete packing"}}`. Expect 401 for missing sessions or inactive assignees, 403 for denied actions, 404 for hidden or missing details, 409 for state, quantity or key conflicts, 422 for invalid scans and inputs, 413 over 16 KB and sanitized 500 for unexpected failures.

## Client and shipping handoff

Khaimuk can display pickedQuantity / requiredQuantity and checkedQuantity / orderItem.quantity and refresh on each transition. Android can use the assigned detail response for barcode lookup without broader product grants. Persist retry keys across timeouts. Never infer a successful scan from local progress alone.

Meili should read `GET /orders/43/parcels` and reuse each existing parcel id as its package identifier. The response includes orderNumber, order status, packingId, actualWeight, closedAt and contents. Example excerpt for one parcel

~~~json
{"id":43,"orderNumber":"SO-43","status":"READY_FOR_SHIPPING","parcels":[{"id":52,"packingId":9,"status":"CLOSED","trackingNumber":null,"contents":[{"orderItemId":81,"quantity":3}]}]}
~~~

Join contents to order detail by orderItemId. Ready orders with missing or inconsistent manifests return 409. Legacy parcels outside readiness with no manifests may return null contents and require review. Never dispatch on null contents or a 409. Contents identify order lines, not individual lots within a line. Partial parcel dispatch needs a separate allocation-consumption contract. Do not recreate parcels. Require completed packing and shipping readiness before dispatch. This module leaves physical and reserved counts unchanged, including at closure. For 500 on hand and 100 reserved, 400 remain available throughout. Bin balances still represent the original reserved source while goods are physically staged. Future dispatch must atomically consume the reservation and physical stock exactly once and append an authorized outbound movement. Existing movement constraints lack that type. Agree the dispatch event and schema with Meili before enabling it. No tracking number, shipment or courier action is generated here.
