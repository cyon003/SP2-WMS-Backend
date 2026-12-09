# Issue #27 implementation report — 8 December 2026

## Scope and baseline audit

Work stayed in SP2-WHM-Backend on `27-master-data-rest-apis-Cyon`, starting from `0f60874` (main merged through PR #26). Existing authentication was verified directly in the consolidated source and integration tests; no old feature branch was merged. No frontend repository changes, dependency upgrades, external integrations, Excel import, commits or pushes were performed.

The backend had 36 models and seven migrations; ProductOwner, Product, ProductBarcode, Warehouse, WarehouseZone, StorageLocation and OnlineStore already defined the master relationships. Only the existing owner-options read endpoint and internal receiving/inventory lookups were implemented. ProductOwner already had an active flag; products and warehouse hierarchy records did not. Unit was already a product string. Category and product-image fields/models were absent.

The audit reviewed routes/app wiring, authentication/permission definitions, seller ownership, schema relations/unique constraints, receiving/inventory transactions and lock order, migrations, test guards and existing documentation. Baseline verification passed 7 core + 26 authentication + 13 receiving/inventory checks. The working tree already contained generated-client changes; unrelated generated `* 2.ts` copies subsequently appeared and were left untouched.

## Implemented behavior

- Five master resources: sellers, products, warehouses, zones and locations, each with create/list/detail/update, search, filtering, pagination, deterministic sorting, activation/deactivation and audit logging.
- Product barcodes: list/detail/create/update, filtering/pagination and global database uniqueness.
- Seller-scoped distinct-unit lookup, using the existing product unit field without a new unit table.
- Existing `/api/owners` frontend contract preserved alongside new `/api/sellers` CRUD.
- Existing middleware/session/RBAC reused; role grants unchanged. Seller reads are constrained in database queries. Cross-seller IDs return 404; writes remain internal-only. Administrator/Office Staff/Supervisor/Warehouse Staff behavior follows existing permissions.
- Strict field whitelists, positive-ID/foreign-key validation, parent activity checks, empty-patch rejection and sanitized consistent errors.
- Existing DB unique constraints protect seller-scoped SKU, global barcode/location code and warehouse-scoped zone name under races.
- No DELETE operations. Parent identities and referenced product/location identity fields are protected. Stock/reservations and unfinished work prevent unsafe deactivation. Seller deactivation revokes linked sessions without deleting identities or associations.
- Receiving/inventory now check the lifecycle state for new product/location work. Master writes share the existing Stage 3/security lock ordering, and audits are committed atomically with changes.

All 28 method/path combinations, permissions, examples, response fields, queries and error statuses are documented in [MASTER_DATA_API.md](MASTER_DATA_API.md). Principal endpoint families are `/api/sellers`, `/api/products`, `/api/warehouses`, `/api/zones`, `/api/locations`; nested barcode/hierarchy paths and `/api/product-units` are also documented there.

## Database changes and preservation

One new forward-only migration, `20261208010000_master_data_lifecycle`, adds `active BOOLEAN NOT NULL DEFAULT true` to four existing tables: Products, WAREHOUSES, WAREHOUSE_ZONES and STORAGE_LOCATIONS. No tables, IDs, relations or old migrations were dropped or rewritten. Prisma remains 7.10.1. Client generation used Prisma; generated types were not manually merged.

All seven pre-existing SQL migration files were checked byte-for-byte against HEAD. The migration was tested on isolated PostgreSQL first, including an upgrade from populated seven-migration master records. It was then applied to the verified local development database at localhost:5433. **All 259 pre-existing application records were compared before/after and preserved**. The database remains at 36 application tables/models, now with eight applied migrations. Zero drift was verified in both the development and isolated test databases. Authentication smoke checks added normal session/audit events only; no fake master/warehouse fixtures were inserted into development.

The historic feature-data transfer tool was updated solely to populate the four new columns with the migration's default and keep its column verification valid. Its supported transition remains covered by regression tests; no development transfer ran. Existing populated historical-main reconciliation blockers are unchanged.

## Verification results

| Suite / verification | Result |
| --- | --- |
| Core and validation | 7 passed |
| Authentication/authorization/user administration | 26 passed |
| Receiving/inventory transactions | 13 passed |
| Main-foundation and lifecycle migration/transfer | 4 passed |
| New master-data real-HTTP/PostgreSQL integration | 18 passed |
| Total current backend checks | **68 passed, zero failed/skipped** |
| TypeScript / production build | Passed |
| Prisma format, validation, client generation | Passed |
| Prisma schema drift: local development and test | No difference |
| Docker Compose validation | Passed |
| Live local health/database/AI endpoints | All 200 |
| Live authenticated master collections/unit lookup/legacy owners | All 200 |

Tests cover persistence, audit rollback, anonymous/unauthorized requests, seller cross-ID/filter isolation, strict invalid/mass-assignment data, relationships, search/pagination/sorting, reactivation, seller-session revocation, history/stock protections, duplicate SKU/barcode/location races and receiving-vs-deactivation serialization. The historical health test now excludes products/warehouses from its unimplemented-route assertion because those routes exist; authentication protection for them is tested in the new suite. No valid security assertions were removed to obtain passes.

Test runs used explicit guarded port 55438, never active development port 5433. The retained isolated test server is stopped after verification. Migration tests create their own temporary databases on that isolated server. The initial new-test failures were test-fixture lifecycle/required-field issues and were corrected; all final suites pass. The existing pg concurrent-query deprecation warning remains unrelated. This repository has no lint script or ESLint configuration; strict TypeScript and configured test/build checks ran instead. No frontend tests or code changes were needed for this backend-only issue.

## Files created or changed

Created:

- `src/master-data/validation.ts` — strict request/query schemas.
- `src/master-data/service.ts` — transactional scoped master operations and safety checks.
- `src/master-data/http.ts` — REST wiring using existing auth middleware.
- `prisma/migrations/20261208010000_master_data_lifecycle/migration.sql`.
- `tests/master-data.integration.mjs`.
- `docs/MASTER_DATA_API.md`, this report.

Modified:

- `src/app.ts` mounts master routes after existing authentication routes.
- `src/stage3/service.ts` checks active masters while preserving existing inventory logic.
- `prisma/schema.prisma` and generated Prisma client for the four fields.
- `tests/health.test.mjs`, `tests/main-foundation.integration.mjs` for new route/schema coverage.
- `scripts/transfer-feature-database.mjs` and `docs/DATABASE_TRANSITION.md` for the new lifecycle defaults.
- `package.json` adds `test:master-data`; no dependency change.
- `docs/BACKEND_PROGRESS.md` links current progress.

No files were staged or committed. The final review removed the confirmed duplicate generated files after archiving them outside the repository. Private environment/account files remain ignored.

## Acceptance and remaining policy decisions

| Acceptance area | Status |
| --- | --- |
| Supported master CRUD/search/filter/pagination/sorting | Complete |
| Existing auth/RBAC and seller isolation | Complete and regression-tested |
| Validation, relational protection, audit and concurrent uniqueness | Complete |
| Safe lifecycle and historical data preservation | Complete under documented conservative policy |
| Existing migration/data safety | Preserved; additive migration verified |
| Categories/images | Not modeled; intentionally not invented |
| Unit management | Product field create/update plus scoped lookup; no independent catalog |
| Frontend/PDA integration instructions | Documented; no client implementation in this issue |
| External API / BigSeller / Excel import | Excluded as requested |

Team decisions remain for a future category/image/unit catalog, inactive warehouse hierarchy archival/reparenting rules, and explicit product-read grants for Warehouse Staff PDA users. Current warehouse/zone deactivation is refused if dependent rows exist—even inactive ones—rather than inventing a cascade policy. Referenced location deactivation is similarly conservative. Future order/picking writers must honor the documented master lifecycle lock/check rules; those services are not added here.

The new endpoints are ready for local review/testing on this feature branch. The backend runs at localhost:5050; no merge into main, commit or push has been performed.

## Final cleanup and review — 9 December 2026

- Inspected all 44 untracked `* 2.ts` generated copies. Every copy matches its HEAD canonical counterpart when trailing whitespace is ignored. Thirty-seven also match the current canonical files; seven contain the older client without the lifecycle fields. No application imports target the duplicates.
- Archived all 44 files with a comparison/checksum manifest at `../.review-artifacts/issue27-prisma-20261209/`, outside this repository, before removing only those verified untracked copies. No unrelated files were removed.
- Removed end-of-line whitespace from canonical generated files only; generated business logic was not edited. The embedded schema matches `prisma/schema.prisma`, the client remains Prisma 7.10.1, and no regeneration or dependency upgrade was needed. Only seven canonical generated files retain meaningful Issue #27 differences. `git diff --check` passes.
- The exact source of the duplicate files cannot be established. Their space-number suffix and older committed contents are consistent with a filesystem copy/synchronization conflict; no repository generator or import creates or uses them. Keep generation to one process, avoid copying generated directories through Finder, and exclude Git working directories from cloud synchronization if enabled. Review untracked generated files and run `git diff --check` before committing; do not hide duplicates with ignore rules.
- Reviewed master-data validation, authorization, ownership scoping, lifecycle checks, audit transactions and concurrency locking, plus route wiring, receiving/inventory checks, migration, transfer script and integration coverage. No implementation blocker was found. Existing role policy and seller ownership remain unchanged. The eighth migration contains only four additive `active` columns.
- Re-ran the production TypeScript build and all 68 checks: core 7, authentication 26, master data 18, receiving/inventory 13, migration/transfer 4; zero failures or skips in the final sequential runs. A combined parallel run exposed shared-fixture interference and the existing numeric-search fixture collision. Run these database suites sequentially; this review did not weaken assertions or alter authentication code. No lint command/configuration exists. The existing PostgreSQL concurrent-query deprecation warning remains.
- Prisma validation and development migration status passed; eight migration checksums match disk, the first seven SQL files match HEAD byte-for-byte, and development schema drift is zero. A private before/after hash comparison preserved all 195 business/audit rows included in this review snapshot. Four transient authentication tables were excluded because login/logout legitimately changes them; this check is distinct from the earlier 259-record migration preservation verification. No development database reset, transfer, warehouse fixture insertion or record deletion occurred.
- Live health/database/AI checks returned 200. Administrator, Supervisor and Office Staff authenticated and read products, warehouses and units. Both sellers authenticated, read their scoped products/units and were correctly denied warehouse access (403); anonymous product access returned 401. Logout returned the documented 200. Initial smoke-script assumptions about logout status and seller warehouse access were corrected to match the existing API; no application change was needed.
- Reviewed the API reference, progress report and transition runbook. Endpoints, permissions, examples, validation, lifecycle restrictions and transition limitations remain documented. Credentials and private environment/account files are not part of the intended changes. Changes remain local and uncommitted for review.
