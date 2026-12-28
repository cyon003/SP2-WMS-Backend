# Batch and expiry guide for Issue 45

## Postman and frontend

Set baseUrl to http://localhost:5050 and select Bearer Token with a private accessToken variable. Use GET without a body. Replace IDs with your own authorized results. Refresh at Bangkok midnight and after warehouse writes.

| GET path under /api/inventory | Permission | Use |
|---|---|---|
| /expiry | inventory.read and inventory.expiry.read | Product pages with nested balance rows and full filtered summary |
| /expiry/summary | Same two permissions | Dashboard totals and optional grouped totals |
| /lots | inventory.read | Lot catalog, including empty batches |
| /lots/:id | inventory.read | One batch with underlying balances and locations, no query |
| /movements?lotId=12 | inventory.movements.read | Batch ledger with transaction references |
| /movements/:id | inventory.movements.read | Movement detail |
| /, /products/:productId, /:id, /summary | inventory.read | Existing inventory views with updated eligibility and balance indicators |

Administrator, Supervisor and Office Staff have catalog reads. Sellers see only their active owner. Warehouse Staff use assigned tasks. No warehouse membership table exists. Warehouse filters narrow results. See [inventory guide](INVENTORY_MANAGEMENT_API.md) for transfers, ledger filters and existing contracts.

```http
GET {{baseUrl}}/api/inventory/expiry/summary?groupBy=warehouse&warningDays=30
GET {{baseUrl}}/api/inventory/expiry?expiryStatus=NEAR&warningDays=7&sort=available&direction=desc
GET {{baseUrl}}/api/inventory/expiry?expiryStatus=EXPIRED&warehouseId=1
GET {{baseUrl}}/api/inventory/expiry?expiryStatus=MISSING
GET {{baseUrl}}/api/inventory/lots?batch=A1&expiryFrom=2027-01-01&expiryTo=2027-03-31
GET {{baseUrl}}/api/inventory/lots/12
GET {{baseUrl}}/api/inventory/movements?lotId=12
```

Expiry and lot lists accept ownerId, productId, warehouseId, zoneId, locationId, lotId, exact sku or barcode, batch substring, inclusive expiryFrom and expiryTo (YYYY-MM-DD), expiryStatus and warningDays (7, 30 default, 90). Page starts at 1, pageSize defaults to 25 with maximum 100. Direction asc by default or desc. Lots sort by ID. Expiry also supports search across name, SKU and barcode, stockStatus LOW, OUT or IN_STOCK and sort sku (default), name or available. Only summary accepts groupBy seller, product, warehouse or location. Invalid filters return 422, missing authentication 401, denied permission or foreign owner 403 and inaccessible details 404.

Example response excerpts for Khaimuk

```json
{
  "page":1, "pageSize":25, "total":1,
  "rows":[{"productId":8,"sku":"A","lots":[{"balanceId":4,"lotId":12,"lotNumber":"A1","expiryDate":"2027-01-10","remainingDays":9,"expiryStatus":"NEAR","onHand":50,"allocated":10,"available":40}]}],
  "summary":{"asOf":"2027-01-01","warningDays":30,"byExpiry":{"EXPIRED":0,"NEAR":50,"NORMAL":0,"UNTRACKED":0,"MISSING":0}}
}
```

Use summary.byExpiry for stored **units** across all matching products. Grouped summaries include groups[].byExpiry and totalGroups. The summary route returns the summary directly. Products may have multiple statuses. Count units once per balance. The product view can include empty products and receiving history. Use positive onHand for physical stock indicators. Use /lots for lot pagination and /expiry for balances without lot records. Standalone lots serialize date-only fields as UTC midnight ISO strings. Read the first ten characters without local conversion. Product balances use YYYY-MM-DD.

## Eligibility and lifecycle

PostgreSQL DATE represents a calendar day. remainingDays is the signed difference from today's Asia/Bangkok date, null if undated. At 17:00 UTC the next Bangkok date starts. EXPIRED includes zero and negative days. NEAR includes 1 through warningDays. NORMAL is later. The query window never changes eligibility. Optional missing dates are UNTRACKED. Required missing dates are MISSING and follow receiving's mandatory-date constraint.

Available equals stored onHand minus allocated exactly once, or zero for EXPIRED and MISSING. Awaiting putaway, damaged and rejected units do not enter normal balances. Expiry changes no physical quantities, reservations or ledger entries. Transfers retain lot identity, even for expired physical stock.

Receipt inspection binds a product and lot number to one immutable expiry through the existing API. Putaway links that lot to balances and movements. Order availability and allocation use the same plan. Earliest eligible dates come first, optional undated balances last, ties by ascending balance ID. For 120 units against 50, 100 and 200 free units in successive eligible months, reserve 50 and 70. All-undated stock retains ID order. Allocation requires active master data and full coverage. A preview holds no stock.

Preparation, picking and packing recheck reserved balances. HTTP 409 EXPIRY_BLOCKED means stop and escalate. Existing pre-handoff cancellation can release reservations. No automatic release, substitution, disposal or post-handoff exception resolution is provided.

## Dispatch contract for Meili

Resolve order line → allocation → balance → product and lot in the dispatch transaction. Validate the completed packing and parcel manifest, active hierarchy, ownership, quantity and reservation coverage. Reuse verifyReservedDate with the current clock for every allocation, even if packing previously succeeded. Fail closed on ambiguity. Serialize with inventory writers and use an idempotent dispatch key. Consume each reservation once, reducing both onHand and allocated and appending movement and audit history atomically. Dispatch is outside Issue 45.

PICK_CREATED links picks to allocations. PARCEL_PREPARED records order-line quantities only. Never infer a specific lot in a split parcel. Precise attribution would require approved parcel-to-allocation links with quantities captured at packing, preserved historical unknowns and transactional total checks. No manufacturing date, automated alerts or minimum remaining shelf-life policy is introduced.
