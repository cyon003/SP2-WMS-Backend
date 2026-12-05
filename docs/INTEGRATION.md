> Historical integration snapshot. For the current main-based candidate and supported migration paths, see [SCHEMA_RECONCILIATION_REPORT.md](SCHEMA_RECONCILIATION_REPORT.md). Earlier API/schema statements below describe their original audit date.

> Authentication update: real database authentication and authenticated sockets are implemented on the security feature branch. See [authentication](AUTHENTICATION.md) and [API contract](API_AUTH.md). Earlier statements below about missing authentication or anonymous sockets describe the previous integration phase. Warehouse HTTP integration remains pending.

# Stage 1–2 integration report — 30 November 2026

> Subsequent maintenance: [CLEANUP_REPORT.md](CLEANUP_REPORT.md). Historical results below describe their original delivery.

> Stage 3 follow-up: [receiving and inventory implementation report](STAGE3.md). This document retains the Stage 1–2 audit as historical evidence.

## Audit and Git history

Actual repositories are `cyon003/SP2-WHM-Backend` and `cyon003/SP2-WHM-Frontend`, matching the local remotes and supplied commit history. The request's `SP2-WMS-*` spelling differs; remotes were not changed.

Backend started clean on local `main` at `810579a`. Fetch found:

- `origin/backend-setup`: `6fb250f` (TypeScript build configuration).
- `origin/wms-database-implementation`: `0ece5a5` (Stage 1–2 schema).
- `origin/main`: `7335b90`, already merging both changes through PRs #2 and #1 (`c2c7dbc`, `7335b90`).

`integration/stage-1-2-backend` starts from that verified remote main. A merge of the teammate branch correctly reported “Already up to date”; no duplicate merge, history rewrite, or authored commit replacement was needed. Local main remains at its original commit. Integration has no upstream configured, and nothing was pushed.

Frontend started on `chore/frontend-cleanup` at `497fbd7` with extensive tracked and untracked MVP work. It was preserved as commit `e8460c8` on `integration/stage-1-2-api` before integration edits. Both repositories remain separate.

## What is implemented

Fourteen Prisma models implement user/RBAC/audit/approval structure and product/warehouse master data. Three SQL migrations exist. There are **no business REST routers, controllers, authorization middleware, password hashing/login endpoints, or CRUD services**. A database model is not an available API.

Existing Express security middleware, CORS, Prisma PostgreSQL adapter, Socket.IO readiness event, Docker Compose, and FastAPI health service are preserved. The only runtime refactor adds injectable health dependencies to `createApp` for deterministic HTTP tests; production still uses real Prisma and FastAPI checks.

Files changed: `src/app.ts`, `package.json`. Files added: `tests/health.test.mjs`, `tests/database-check.mjs`, this report. No schema, migration, lockfile, credentials, or environment file changes.

Client generation produced duplicate `* 2.ts` copies in the working tree. All 16 were verified byte-identical to their canonical generated files and preserved in a temporary backup outside the repository. No canonical generated source changes were required.

## Actual API inventory

All endpoints below currently require **no authentication or authorization**. Health availability must never be interpreted as authorization or business readiness.

| Service   | Method / endpoint                                        | Parameters / body                                 | Successful response                                                                                  | Failure / status                                                                      |
| --------- | -------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Express   | GET `/api/health`                                        | None                                              | `{status:"success", message:"SiamHub WMS Backend is running"}`                                       | Implemented                                                                           |
| Express   | GET `/api/db-health`                                     | None                                              | `{status:"success", message:"PostgreSQL connected through Prisma"}`                                  | 503 `{status:"error", message:"Database connection failed"}`                          |
| Express   | GET `/api/ai-health`                                     | None                                              | `{status:"success", service:"AI", data:{status:"success", message:"SiamHub AI Service is running"}}` | 503 `{status:"error", message:"AI service unavailable"}`; 5-second downstream timeout |
| FastAPI   | GET `/health`                                            | None                                              | `{status:"success", message:"SiamHub AI Service is running"}`                                        | Implemented health only                                                               |
| FastAPI   | POST `/analyze`                                          | JSON: `product_id: string`, `description: string` | `{product_id, status:"received", message:"AI model not implemented yet"}`                            | Placeholder, not AI analysis; invalid input returns 422                               |
| FastAPI   | GET `/openapi.json`, `/docs`, `/redoc`                   | None                                              | Generated API schema/documentation                                                                   | Framework-generated routes                                                            |
| Socket.IO | `/socket.io/` transport; server event `connection:ready` | Standard Socket.IO handshake                      | `{message:"Connected to SiamHub WMS"}`                                                               | Connection infrastructure only; no chat/task events                                   |

No login/users/roles/permissions/owners/stores/products/barcodes/warehouse/zone/location APIs are implemented. Unknown REST paths return 404. No speculative endpoint URLs were added to frontend services.

## Database and supplied ERD review

Reference: user-provided `ERD_SP2 1.png`. The audit covers implemented stages only; later receiving, inventory, orders, picking, packing and shipping tables in the diagram are not yet implemented.

| Area                           | Verification                                                                                                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Users                          | Integer serial PK; unique email varchar(255); full name varchar(150); required password hash; optional PIN hash; status and 2FA defaults; created timestamp. Matches visible ERD fields.                                             |
| Roles / Permissions            | Integer serial PKs; unique names; optional descriptions.                                                                                                                                                                             |
| User_Roles / Role_Permissions  | Composite PKs, real foreign keys, indexed reverse lookup columns; CASCADE on owning user/role, RESTRICT on referenced role/permission.                                                                                               |
| Audit / approvals              | JSON before/after values; typed timestamps; required requester, optional approver; indexed user/reference/status/time fields. Polymorphic record/reference IDs are integers, not enforced foreign keys to arbitrary business tables. |
| Product owners / online stores | Integer PKs, required owner FK on stores, indexed owner; names/platform lengths match diagram.                                                                                                                                       |
| Products                       | Integer PK, owner FK, varchar fields, Decimal(10,2) weight, lot/expiry booleans, minimum-stock default. SKU indexed; composite unique `(ownerId, sku)`.                                                                              |
| Barcodes                       | Integer PK, unique barcode value, indexed product FK, CASCADE when product is removed.                                                                                                                                               |
| Warehouses / zones / locations | Integer PKs and indexed FKs; zone name unique within warehouse; location code globally unique; optional address/description/row/level/bay/capacity; RESTRICT protects children.                                                      |

ERD decisions requiring teammate agreement (schema unchanged):

- The image labels `Products.sku` UNIQUE and also labels `owner_id` UNIQUE, while drawing a one-to-many owner relationship. Prisma instead allows many products per owner and enforces SKU uniqueness per owner. Do not silently change either interpretation.
- Prisma adds global location-code uniqueness and per-warehouse zone-name uniqueness not explicitly labeled in the image.
- SQL mappings use `User_Roles`/`Role_Permissions`; diagram casing differs. PostgreSQL quoted names are case-sensitive; future SQL must use actual mappings.
- Diagram does not fully define nullability, defaults, deletion policies, or indexes; those cannot be certified from the image alone.
- No User-to-ProductOwner association exists in the implemented schema (nor clearly in the supplied user model). Backend seller isolation cannot safely copy the frontend `clientId` assumption without an agreed ownership relation.
- Multi-role users in SQL differ from the frontend's single role. IDs are integers in SQL versus string IDs in local fixtures. Product master records do not include inventory totals, reservations, damage, location assignments or expiry balances. Do not fabricate these fields from master records.
- Free-text status/type columns, minimum stock, weight and capacity have no domain/nonnegative checks. Email uniqueness is case-sensitive. Confirm intended normalization/validation policies before production use.

### Confirmed populated-database migration blocker

Stage 1 renames `User` to `Users`, **drops legacy UUID `id`, `role`, and `updatedAt`**, introduces serial IDs, and adds `password_hash NOT NULL` without a backfill. An isolated test with one legacy user fails with PostgreSQL `23502` on `password_hash`. Even with that error fixed, legacy identities/roles need an explicit mapping and migration policy.

**Do not apply these migrations to a populated existing database.** Agree an identity/role mapping and credential enrollment strategy, take verified backups, and rehearse a data-preserving upgrade with the backend owner. Existing migration history was not rewritten. No live warehouse database was modified.

## Verification

- Current frontend baseline: lint, TypeScript/build/credential-exclusion check, 106 automated tests passed.
- Backend baseline: production build passed; original `npm test` was only a failing “no test specified” placeholder.
- Added backend HTTP suite: 5 tests pass (contracts, dependency failures, security headers, CORS, nonexistent business APIs).
- `npm ls --depth=0`: installed backend dependencies resolved; Node 26.8.2 / npm 11.19.1. No dependency upgrades performed.
- Prisma validate and client generation: pass. Generated canonical source unchanged.
- PostgreSQL 17 isolated container: all 3 migrations deploy; migrate status up to date; Prisma schema diff reports no difference.
- Database check: 14 tables; unique SKU-per-owner and barcode rules; required password hash; invalid FK rejection; owner/zone deletion RESTRICT; product/barcode CASCADE verified. Fixtures rolled back.
- Populated legacy migration failure reproduced and rolled back in a separate disposable database.
- `docker compose config --quiet`: pass. Original Compose services/volume were not started or reset.
- FastAPI Docker image built successfully from the repository Dockerfile and pinned requirements.
- Final frontend and live HTTP/Socket verification results are recorded in the frontend integration report.

## Security and production limitations

Helmet and configured-origin credentialed CORS remain enabled. A foreign origin receives the configured allowed-origin header, not its own origin, so browsers deny access; CORS is not server authorization. Socket.IO currently has no authentication and emits only a readiness message. FastAPI `/analyze` remains an unauthenticated acknowledgement stub.

Password hashes are schema fields only: hashing, verification, rate limiting, authenticated sessions, CSRF strategy, RBAC enforcement and server-side seller isolation are still missing. Existing frontend local authentication is for development only, is not a security boundary, and is excluded from production bundles. Production login remains unavailable until a real adapter is supplied.

The existing Compose password is a development default. This integration did not copy it to new configuration or commit actual environment values. Use deployment-managed credentials for any persistent environment. No secrets or `.env` files were staged.

## Run locally without touching existing warehouse data

Use an isolated database first. The following names and ports are dedicated to disposable verification; if a name/port already exists, inspect it rather than reusing an unknown database. The trust setting is only for this loopback-bound, temporary-data test container.

```sh
docker run -d --name siamhub-integration-pg-20261130 \
  --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_USER=integration -e POSTGRES_DB=siamhub_integration \
  -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1:55437:5432 postgres:17
```

In the backend repository, configure `DATABASE_URL` to the disposable `siamhub_integration` database, `PORT=55051`, `FRONTEND_URL=http://localhost:5173`, and `AI_SERVICE_URL=http://127.0.0.1:58001` in the process environment. Do not reuse the real warehouse database URL for these commands.

```sh
npm ci
npx prisma validate
npx prisma generate
npx prisma migrate deploy
npx prisma migrate status
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
npm test
node tests/database-check.mjs
docker build -t siamhub-integration-ai-20261130 ./ai-service
docker run -d --name siamhub-integration-ai-20261130 -p 127.0.0.1:58001:8000 siamhub-integration-ai-20261130
npm run start
```

`tests/database-check.mjs` deliberately ignores `.env`/`DATABASE_URL` and uses only the fixed disposable database on port 55437. It creates `siamhub_legacy_probe` and requires a fresh test cluster for each run. Unit HTTP tests use injected dependencies and temporary loopback ports. Sandbox environments must allow local listening/connections.

Stop the backend with Ctrl-C and stop only the two named test containers after verification. The database container uses tmpfs; stopping it discards test data. Never use `docker compose down -v` on the user's existing project.

## Next development sequence

1. Agree the ERD uniqueness/ownership/multi-role questions and the populated-user migration strategy.
2. Backend owner implements shared authentication/session/RBAC APIs, secure password handling, and seller ownership checks.
3. Agree actual request/response contracts, pagination, error formats and permissions for master-data CRUD in the requested order: users, roles, owners, stores, products, barcodes, warehouses, zones, locations.
4. Implement frontend DTO adapters only after those APIs pass contract and authorization tests. Preserve numeric backend IDs separately from SKU/display identifiers; do not infer stock values.
5. Add receiving and inventory transactions, balances, movements and lots, then outbound/shipping/approval/messaging integrations. Coordinate native Android PDA access through the same backend; no PDA web pages are added.
6. Open integration PRs for review. No main merge or remote push has been performed.
