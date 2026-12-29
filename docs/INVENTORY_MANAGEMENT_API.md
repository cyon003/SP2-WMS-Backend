# Inventory Management REST API

Inventory reads share Stage 3 balances, receipt items, lots and the append-only ledger. Use the existing authenticated client. All paths below are relative to `{{baseUrl}}/api/inventory`, with `baseUrl` set to `http://localhost:5050` for local Postman testing. Choose Bearer Token and supply `{{accessToken}}` privately. Use a separate isolated server for transfers.

| Method and suffix | Required permission | Result |
|---|---|---|
| GET / | inventory.read | Product rows with nested balances in `lots`, plus full filtered summary |
| GET /:id | inventory.read | One balance by balanceId, with product and owner |
| GET /products/:productId | inventory.read | Same list shape restricted to one product |
| GET /summary | inventory.read | Filtered totals and optional groups |
| GET /lots | inventory.read | Lot rows including lots without balances |
| GET /lots/:id | inventory.read | One lot with quantities and matching locations |
| GET /movements | inventory.movements.read | Chronological ledger |
| GET /movements/:id | inventory.movements.read | One movement |
| GET /transfers | inventory.movements.read | Ledger restricted to TRANSFER |
| POST /transfers | inventory.transfer | Updated destination balance |

Administrator, Supervisor and Office Staff can read. Only Administrator and Supervisor can transfer. Sellers read their own products, lots and movements. Foreign details return 404, foreign owner filters 403 and foreign product lists are empty. Warehouse Staff has assigned receiving and putaway access only. No new grants or warehouse membership model were introduced. Staff names are omitted from seller movement reads. No endpoint accepts direct balance edits, adjustments or ledger mutations.

## Quantities and relationships

Each product belongs to one owner. Each balance identifies a product, optional lot and storage location within a zone and warehouse. A product row's `lots` contains one entry per balance, including null-lot stock. Use `balanceId` for details and transfers. The standalone lot resource identifies a product and batch, with `locations` containing underlying balances.

- `onHand` is physically stored quantity, including reserved and expired units. `allocated` is the stored quantityAllocated counter. StockAllocation records link orders to balances and are not deducted a second time.
- `available` sums onHand minus allocated for each unexpired balance. Expired balances contribute zero. An absent expiry is UNTRACKED when optional and MISSING with zero availability when required. See [expiry monitoring](EXPIRY_BATCH_TRACKING_API.md). The printed date is expired starting at Bangkok midnight. NEAR means after today through the warning horizon, inclusive. Later dates are NORMAL.
- `awaitingPutaway` sums finalized accepted quantities less completed task quantities. Unfinished tasks do not increase balances. `receivingDamaged` and `receivingRejected` are cumulative finalized inspection counts, not current quarantine balances. All three are null for bin or zone filters because receipt staging has no storage bin. They never add to availability.
- OUT means zero available. LOW means positive availability at or below the product minimum. IN_STOCK means above it. Summary products, lowStock, outOfStock, expiredProducts and nearExpiryProducts count products. One product can have separate near and expired lots. Totals are unit counts without unit conversion.
- With 500 stored and 100 allocated, 50 awaiting putaway leaves 400 available. Storing the 50 makes 550 on hand and 450 available. RECEIVING movements alone never change stored stock.

## Postman examples

Send each GET with the same bearer header. Substitute actual IDs from your dataset.

~~~http
GET {{baseUrl}}/api/inventory?ownerId=1&barcode=885000000001&pageSize=25
GET {{baseUrl}}/api/inventory/products/12?warehouseId=3
GET {{baseUrl}}/api/inventory/42
GET {{baseUrl}}/api/inventory/summary?productId=12&groupBy=location
GET {{baseUrl}}/api/inventory/lots?productId=12&expiryFrom=2026-12-01&expiryTo=2027-01-31
GET {{baseUrl}}/api/inventory/lots/8
GET {{baseUrl}}/api/inventory/movements?warehouseId=3&from=2026-12-01&to=2026-12-31&direction=asc
GET {{baseUrl}}/api/inventory/movements/101
GET {{baseUrl}}/api/inventory/transfers?locationId=7
~~~

Abbreviated example of a list response with HTTP 200

~~~json
{"page":1,"pageSize":25,"total":1,"rows":[{"productId":12,"ownerId":1,"ownerName":"Seller A","sku":"ABC","productName":"Carton","barcodes":["885000000001"],"onHand":500,"allocated":100,"available":400,"awaitingPutaway":50,"lots":[{"balanceId":42,"locationId":7,"lotId":8,"onHand":500,"allocated":100,"available":400}]}],"summary":{"products":1,"onHand":500,"allocated":100,"available":400,"awaitingPutaway":50}}
~~~

Lists use page 1–100000 and pageSize 1–100, default 1 and 25. Use direction asc or desc. Product lists default to ascending SKU, lots to ascending ID, movements to descending creation time with ID as tie breaker. Detail routes reject query fields.

| Resource | Filters |
|---|---|
| Products, summary and lots | ownerId, productId, sku, barcode, warehouseId, zoneId, locationId, lotId, batch, expiryFrom, expiryTo, expiryStatus, warningDays |
| Products and summary | search across name, SKU and barcode, stockStatus, sort by sku/name/available |
| Summary only | groupBy product, seller, warehouse or location. Groups use numeric id and stored onHand/allocated/available, ordered by ID and paginated. totalGroups counts stored groups. Receipt quantities remain in overall totals. |
| Movements and transfers | ownerId, productId, lotId, warehouseId, locationId, movementType, from, to |

Use exact SKU/barcode or batch substring. Select warningDays 7, 30 (default) or 90. Dates are inclusive YYYY-MM-DD. Movement timestamps use Bangkok calendar bounds. Product path IDs cannot be repeated in the query. Location-filtered lot lists require a matching balance. Warehouse history matches either endpoint and resolves binless RECEIVING through its receipt item. Bin history excludes those binless events. Supported ledger types are RECEIVING, PUTAWAY, TRANSFER, ADJUSTMENT_IN and ADJUSTMENT_OUT. Each row retains referenceType, referenceId, createdById, createdAt, quantity and applicable locations, lot and reason.

## Transfer procedure

Select a source balance and an active destination using existing Master Data locations in the same warehouse. In Postman select POST, raw JSON and Content-Type application/json. Set Idempotency-Key to a fresh UUID stored in a variable, kept stable across retries.

~~~http
POST {{baseUrl}}/api/inventory/transfers
Authorization: Bearer {{accessToken}}
Idempotency-Key: {{transferKey}}
Content-Type: application/json

{"balanceId":42,"destinationId":9,"quantity":25,"reason":"Replenish picking bin"}
~~~

Example HTTP 200 response, abbreviated

~~~json
{"id":57,"productId":12,"locationId":9,"lotId":8,"quantityOnHand":25,"quantityAllocated":0}
~~~

The source determines seller, product and lot. The destination inherits the lot and expiry. Quantity must be a positive integer within unallocated stock and destination capacity after putaway reservations. Both hierarchies, product and seller must be active. Same-bin and cross-warehouse moves fail. Expired stock retains its expiry and zero availability during internal relocation under the existing physical transfer rule. No disposal or in-transit workflow is implied.

The source debit, destination credit, TRANSFER entry referencing the source balance, audit and request result share one transaction. Replay the identical body and key (8–100 characters) after a timeout. A different actor, payload or operation with that key conflicts. Refresh both balances and transfer history after success.

Errors use the shared envelope, for example `{"error":{"code":"INSUFFICIENT_STOCK","message":"Insufficient unallocated stock"}}`. Expect 401 for invalid sessions, 403 for forbidden operations, 404 for missing details, 409 for insufficient stock, capacity or key conflicts, 422 for invalid input or hierarchy, 413 for oversized JSON and 500 for unexpected failures.

Frontend clients should reuse the existing authenticated request adapter and use summary totals across pages. Android clients can use barcode, locationId and lotId filters with a permitted identity. The current Warehouse Staff role cannot call these routes. Keep using assigned receipt lookups and putaway task details until a grant change is approved. See the [verification report](INVENTORY_MANAGEMENT_IMPLEMENTATION_REPORT.md) for testing and limitations.

### Physical identifiers and operational type

Inventory product detail returns locationId, locationCode and locationType on each balance in rows[].lots[]. Keep the scanned code exactly as returned. A code like BIN-01 may have type STORAGE. Only active STORAGE under an active zone and warehouse contributes to available quantity, subject to expiry and reservations. STAGING and QUARANTINE retain on-hand counts. Ordinary transfers support temporary staging but reject either endpoint in quarantine with HTTP 422. Normal inbound putaway must use STORAGE.
