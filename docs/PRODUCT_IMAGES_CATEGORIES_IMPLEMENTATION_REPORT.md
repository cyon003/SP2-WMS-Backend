# Product Images & Categories: implementation review

Verified 30 December 2026 for backend issue #51 on `51-product-images-categories`.

## Delivered behavior

The backend accepts image URLs supplied by client/BigSeller data. Authorized internal product editors can create and archive owner-scoped category trees, assign products, and maintain ordered galleries with one primary image. Sellers can read only their assigned owners and remain read-only. Existing product reads include the saved category and image metadata.

Nine new method/path pairs are mounted in the existing authenticated master-data router. The [API contract](PRODUCT_IMAGES_CATEGORIES_API.md) documents request fields, filters, error codes, permissions, and cover-selection behavior. `package.json` adds `test:product-catalog` to build and exercise the new routes; JSON does not permit inline comments, so that script is explained here.

## Code flow

1. Strict Zod schemas trim category names, normalize HTTP/HTTPS image URLs, reject credentials and unknown fields, and validate numeric IDs and pagination.
2. The service rechecks the current session and permissions, applies seller ownership scope, and uses the existing warehouse/security transaction lock order for writes.
3. Category checks reject foreign or inactive assignment targets, hierarchy cycles, and archival with active dependants. Gallery changes enforce a maximum of 20 links, select a replacement cover when needed, and write their audit event in the same transaction.
4. PostgreSQL enforces owner-qualified category relationships, case-insensitive sibling names, distinct product URLs, and at most one primary image. Generated Prisma types expose these relationships to the existing service layer.

Image links are metadata. This issue does not add file storage, remote image fetching, a BigSeller API connection, or Excel import. The frontend checkout has no feature edits in this change; category/image management screens still require wiring to these endpoints.

## Data preservation

Migration `20261230010000_product_images_categories` is the seventeenth migration. It adds two tables and nullable `Products.category_id`; existing migration SQL is unchanged. There are now 49 application tables. Existing products start uncategorized, and new catalog metadata does not change SKU identity, balances, allocations, or stock movements.

The legacy feature-database transfer explicitly maps absent category data to null. Its source/history checks, empty-target requirement, row verification, and rollback behavior remain in place. The transfer regression verifies that category and image tables stay empty and source records remain intact. See the [transition runbook](DATABASE_TRANSITION.md) and the existing [lineage restrictions](DATABASE_RECONCILIATION_REPORT.md).

## Verification

Backend suites ran sequentially against a dedicated disposable PostgreSQL 17 server on loopback port 55438. The normal demo database was not used for fixture suites. Commands below ran with the existing guarded database environment and private process credentials.

| Check | Result |
| --- | --- |
| `npm test` | Build and 15 unit/core tests passed |
| `node --test tests/auth.integration.mjs` | 26 passed |
| `node --test tests/master-data.integration.mjs` | 19 passed |
| `node --test tests/stage3.integration.mjs` | 13 passed |
| `node --test tests/receiving.integration.mjs` | 17 passed |
| `node --test tests/main-foundation.integration.mjs` | 6 passed |
| `node --test tests/inventory.integration.mjs` | 9 passed |
| `node --test tests/orders.integration.mjs` | 9 passed |
| `node --test tests/expiry.integration.mjs` | 6 passed |
| `node --test tests/adjustments.integration.mjs` | 10 passed |
| `node --test tests/fulfillment.integration.mjs` | 9 passed |
| `npm run test:product-catalog` | Build and 14 HTTP/PostgreSQL tests passed |
| `npm run test:foundation-api` | 3 passed |
| Backend total, counting each test once | **156 passed, zero failed or skipped** |
| `prisma validate` | Schema valid |
| `prisma migrate deploy` | Fresh 17-migration isolated database and additive demo upgrade succeeded |
| `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` | No modeled difference detected |
| Existing frontend `npm test -- --reporter=dot --maxWorkers=2` | **162 passed** across 16 files |
| Running local-demo API checks | Health, database, AI, category/image reads and existing inventory passed |

New catalog integration coverage includes authentication, seller scope and role revocation, strict inputs, category name uniqueness and cycles, archival/reactivation, classification filters, nested image identity, URL CRUD, primary changes, audit records, duplicate-write rollback, concurrent additions and cover selection, database constraints, and preservation of a real receiving/putaway stock ledger. Four new unit tests cover the input contract. The migration suite adds a populated sixteen-to-seventeen rehearsal that compares every original field and checks null initial classification.

The initial full regression found the missing null mapping in the legacy transfer tool. That mapping was added, and all six migration/transfer cases passed on rerun. No check remains failing.

For the separate local demo on port 55439, product, inventory-balance, stock-movement and allocation records were captured before migration and compared afterward. Every original value and row count matched; the demo retains 10 on-hand units. A temporary Office Staff session verified the expanded product API and was logged out afterward.

Frontend tests used preview fixtures for UI unit tests plus the live backend URL and a temporary server-side test token for service checks. The running browser app remains in backend mode. Frontend source files, environment files, generated private credentials, and local demo helpers are outside this backend commit.
