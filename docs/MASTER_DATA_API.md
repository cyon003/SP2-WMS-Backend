# Master Data REST APIs — Issue #27

Current extension: [Issue #51 product images and categories](PRODUCT_IMAGES_CATEGORIES_API.md) adds owner-scoped classification, product filters, and image URL galleries. The original Issue #27 implementation record follows.

Implemented on `27-master-data-rest-apis-Cyon`. Base path **`/api`** preserves the existing authentication/API convention; no `/api/v1` migration is introduced. All endpoints require a valid existing opaque Bearer access token. Responses are JSON and non-cacheable. Existing origin/CSRF rules and sanitized error middleware apply. The existing `GET /api/owners` dropdown contract is unchanged; seller CRUD uses `/api/sellers`.

## Endpoints and permissions

Each resource below supports **GET collection**, **GET `/:id`**, **POST collection** and **PATCH `/:id`**. POST returns 201; reads/updates return 200. Deactivate or restore with PATCH `{ "active": false }` / `{ "active": true }`. There is deliberately **no DELETE endpoint**.

| Resource | Read permission | Create permission | Update/deactivation permission |
| --- | --- | --- | --- |
| `/sellers` | `owners.read` | `owners.manage` | `owners.manage` |
| `/products` | `products.read` | `products.create` | `products.update` |
| `/warehouses` | `warehouses.read` | `warehouses.manage` | `warehouses.manage` |
| `/zones` | `warehouses.read` | `zones.manage` | `zones.manage` |
| `/locations` | `warehouses.read` | `locations.manage` | `locations.manage` |

Additional endpoints:

| Method | Path | Permission / behavior |
| --- | --- | --- |
| GET | `/products/:id/barcodes` | `products.read`; paginated and seller-scoped |
| GET | `/products/:id/barcodes/:barcodeId` | `products.read`; must belong to that product |
| POST | `/products/:id/barcodes` | `products.manage_barcodes`; 201 |
| PATCH | `/products/:id/barcodes/:barcodeId` | `products.manage_barcodes`; 200 |
| GET | `/warehouses/:id/zones` | `warehouses.read`; parent existence checked |
| GET | `/warehouses/:id/locations` | `warehouses.read`; parent existence checked |
| GET | `/zones/:id/locations` | `warehouses.read`; parent existence checked |
| GET | `/product-units` | `products.read`; distinct existing units, seller-scoped |

These define 28 method/path combinations. No destructive barcode deletion is offered. Barcode updates are audited; barcodes have no independent lifecycle column.

## Role behavior

Existing grants are reused without changing the role catalog or overwriting database grants. Normally Administrator can manage all resources; Office Staff can create/update products and manage barcodes; Supervisor can read; Sellers can read only their own seller/products/barcodes/units. Seller scope is imposed inside database queries and cannot be widened through owner filters or IDs. Foreign seller records return 404. Seller mutations are refused even if a custom role accidentally supplies a write grant. Seller accounts never see warehouse-layout data through these endpoints.

Warehouse Staff retains Android-only login. Its current canonical grants do **not** include master-data reads; these endpoints return 403 until the team explicitly authorizes relevant permissions. No Android app or permission expansion is included.

## Request examples

Seller (ProductOwner, not a new authentication user):

```json
{"ownerName":"Example seller","address":"Warehouse customer address"}
```

Product:

```json
{"ownerId":1,"sku":"SKU-001","productName":"Example product","unit":"piece","weight":1.25,"tracksLot":true,"tracksExpiry":true,"minStockLevel":10}
```

Warehouse:

```json
{"warehouseName":"Main warehouse","address":"Example address"}
```

Zone:

```json
{"warehouseId":1,"zoneName":"A","description":"Receiving storage"}
```

Location:

```json
{"zoneId":1,"locationCode":"A-01-01","rowNo":"A","levelNo":"01","bayNo":"01","locationType":"STORAGE","capacity":100}
```

Barcode create/update:

```json
{"barcodeValue":"8850000000012"}
```

PATCH accepts a nonempty subset of the resource fields. All schemas are strict: unknown fields, IDs in bodies, stock quantities, permission fields and nested relational assignments are rejected. Product `ownerId`, zone `warehouseId` and location `zoneId` are immutable after creation; supplying the same value is allowed.

## List queries

Common collection parameters:

- `page`: 1–100000, default 1; `pageSize`: 1–100, default 25.
- `search`: trimmed, maximum 200 characters, case-insensitive substring of the resource name; products also search SKU.
- `active=true|false`: omitted means both active and inactive records.
- `sortOrder=asc|desc`, default asc; `sortBy=id` by default.
- Supported sort fields: `id` and the resource name (`ownerName`, `productName`, `warehouseName`, `zoneName`, `locationCode`); products additionally support `sku` and `unit`. Non-ID sorts add ID as a deterministic tie-breaker.
- Product filters: `ownerId`, exact `unit`, exact `barcode`.
- Zone filter: `warehouseId`.
- Location filters: `zoneId`, `warehouseId`.
- Unsupported query keys or filters for another resource return 422. IDs must be positive 32-bit integers. Nested routes enforce their path's parent regardless of a query's parent value.

Example: `GET /api/products?ownerId=1&search=shirt&active=true&sortBy=sku&sortOrder=asc&page=1&pageSize=25`.

Barcode and unit collections accept `page`, `pageSize`, `search`, `sortOrder`; they sort by barcode text or unit respectively. Unit search is case-insensitive. Units are distinct values already used on visible products, not a new unit catalog; change a product's `unit` through POST/PATCH. There is no independent unit creation/deletion operation.

Collection response:

```json
{"rows":[{"id":1,"ownerId":1,"sku":"SKU-001","productName":"Example product","unit":"piece","weight":"1.25","tracksLot":true,"tracksExpiry":true,"minStockLevel":10,"active":true}],"total":1,"page":1,"pageSize":25}
```

Details/create/update return the resource object directly. Decimal weight is serialized as a string by Prisma. Unit rows are `{ "unit": "piece" }`. No user passwords, hashes, tokens or user lists are returned by master endpoints.

## Validation, uniqueness and lifecycle safety

Names and codes are trimmed and nonempty. Seller/warehouse names: max 150; product name: 255; SKU: 100; unit: 50; zone name/location code: 100; barcode: 150; address/description: 4000. Optional text can be cleared with null. Weight must be nonnegative, at most 99999999.99, and at most two decimal places. Minimum stock and capacity must be nonnegative 32-bit integers; capacity and weight may be null. Location codes use ASCII letters/digits plus `.`, `_`, `/`, `-`, and start with a letter/digit. Location type and rack coordinate fields have a 50-character limit. Numeric body values and booleans must be actual JSON numbers/booleans.

Existing PostgreSQL unique constraints enforce `(ownerId, sku)`, global barcode, `(warehouseId, zoneName)` and global location code. Values are case-sensitive under the existing database rules; case-insensitive searching does not imply case-insensitive uniqueness. Seller/warehouse names are not unique in the existing schema. No extra unique constraint is imposed on existing data.

- Products require an active seller. Warehouses/zones/locations use the existing warehouse→zone→location hierarchy. Creating/updating a zone/location requires active ancestors.
- Product SKU, unit and lot/expiry tracking fields cannot change once any receipt, lot, balance, movement or order item references the product. Descriptive metadata remains editable.
- Product deactivation is blocked while stock/allocations or unfinished receipt, putaway or order work exists. Historical completed records remain untouched.
- Referenced location identity fields cannot change. Any existing balance, movement, putaway or pick reference prevents location deactivation, including zero-stock historical references. Capacity cannot be reduced below stock plus outstanding putaway reservations.
- Warehouse deactivation is blocked if it has zones or receipt references; zone deactivation is blocked if it has locations. This conservative policy does not cascade changes or erase history. A future archival workflow would require a separately agreed business policy.
- Seller deactivation requires no active products or unfinished receipts/orders. Linked user/owner records remain; existing linked sessions are revoked. Authentication rejects an inactive seller owner; reactivation permits a fresh login.
- Existing receiving/inventory services reject inactive products/parents/locations for new work. Reads retain historical visibility.

Mutations execute in one transaction with audit insertion. Master writes use the same warehouse-operation advisory lock and security-lock order as authorized receiving/inventory writes, preventing deactivation from racing those services. Database uniqueness remains authoritative for concurrent insert attempts. These application guards do not make arbitrary direct SQL writes safe; future order/picking writers must adopt compatible lifecycle checks/locking. No on-hand stock is stored in product master records.

Audit records use the existing append-only audit infrastructure, with `MASTER_CREATED`, `MASTER_UPDATED`, `BARCODE_CREATED`, `BARCODE_UPDATED`, the physical table name, actor ID and before/after master fields. No successful audit is committed when a mutation rolls back.

## Errors

Existing envelope: `{ "error": { "code": "DUPLICATE", "message": "A record with this unique value already exists." } }`.

| Status | Examples |
| --- | --- |
| 401 | Missing/expired/revoked token |
| 403 | Missing permission, forbidden seller mutation/layout access, untrusted origin |
| 404 | Missing record or record outside seller scope |
| 409 | Duplicate unique value; stock/history/lifecycle conflict |
| 422 | Invalid or unknown fields, missing/inactive parent, invalid ID/query |
| 413 | Existing 16 KB JSON request limit exceeded |
| 500 | Sanitized unexpected failure; no internal SQL/credentials returned |

## Schema and deployment

New migration: `20261208010000_master_data_lifecycle`. It adds `active BOOLEAN NOT NULL DEFAULT true` to Products, WAREHOUSES, WAREHOUSE_ZONES and STORAGE_LOCATIONS inside a transaction. ProductOwner already had `active`. No new models, category tables or image fields were added. Existing seven migrations and checksums remain unchanged; current schema has eight migrations and 36 application models/tables.

The migration was applied to isolated databases first, then to the confirmed local `siamhub_wms` development database, with 259 pre-existing records verified unchanged. No reset, deletion, transfer or destructive schema operation was used. Do not rewrite the new migration after it has been applied.

For another environment, review branch changes and use normal forward deployment:

```sh
npm ci
npx prisma migrate deploy
npx prisma generate
npm run build
```

The old feature-history transfer tool now supplies `active=true` for the four newly introduced columns, matching their migration default. That tool was regression-tested only; no development data transfer occurred. Older populated main-history reconciliation restrictions remain separate from this additive lifecycle upgrade.

## Client integration

Frontend: use the existing authenticated `backendRequest` adapter, map list `rows/total/page/pageSize`, send PATCH for changes/status, and handle 409 as a business conflict. Continue using `/api/owners` for the existing owner dropdown; migrate deliberately to `/api/sellers` when a full seller-management screen is built. Do not infer authorization solely from hidden buttons. No frontend code/theme changes were made.

Android: use existing Android login/refresh transport, then `Authorization: Bearer ...`. Applicable permissions are enforced identically. Do not embed an administrator credential in the PDA app. Product master reads for Warehouse Staff need a reviewed grant decision before PDA consumption. External integrations and Excel import are not implemented here.

## Tests

The existing test container uses port 55438. Never point tests at the development database on 5433. Run suites separately, not concurrently against shared fixtures:

```sh
npm test
DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npx prisma migrate deploy
STAGE3_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npm run test:master-data
STAGE3_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npm run test:auth
STAGE3_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npm run test:stage3
FOUNDATION_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npm run test:foundation
```

The foundation suite creates uniquely named databases only on that isolated server. The original historical Stage 1–2 `database-check.mjs` is not a current schema test. No lint script exists in this backend; strict TypeScript checks are part of `npm run build`. No dependency upgrades were made.

Location codes such as `BIN-01` identify physical places. The separate locationType accepts STORAGE (normal putaway and allocation), STAGING (temporary holding) and QUARANTINE (restricted). BIN is not an API type. Standard internal transfers can move unreserved stock between storage and staging. Quarantine requires a separate authorized workflow.
