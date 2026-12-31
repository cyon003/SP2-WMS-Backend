# Catalog and damage/return integration: 31 December 2026

PR #59 now incorporates main's PR #60 through a history-preserving integration. The combined schema retains categories, image galleries, damage reports and returns; Prisma Client was regenerated to resolve its conflicts. All 161 backend tests passed, including a returns-first migration rehearsal and a cross-feature catalog regression. Both parent migration histories remain unchanged; the combined schema has 18 migrations and 51 application tables. See the [integration verification](PRODUCT_IMAGES_CATEGORIES_IMPLEMENTATION_REPORT.md#pr-59-integration-verification-31-december-2026). Frontend source and the running demo database were not changed.

# Product images and categories: 30 December 2026

Issue #51 adds owner-scoped category trees, optional product classification, and image URL galleries on `51-product-images-categories`. Nine new routes reuse product permissions, enforce seller isolation, and record transactional audits. All 156 backend tests and 162 frontend tests passed. Migration 17 preserves existing product values; the separate local demo retains 10 stock units. Frontend management-screen wiring remains separate. See the [API contract](PRODUCT_IMAGES_CATEGORIES_API.md) and [verification report](PRODUCT_IMAGES_CATEGORIES_IMPLEMENTATION_REPORT.md).

# Stock adjustment and approval — 28 December 2026

Issue 46 adds seven adjustment routes, independent review and atomic stock corrections. All 129 checks passed. Development fingerprints matched for 357 records and eight migration entries. Existing accounts require separately approved permission synchronization. See the [API guide](STOCK_ADJUSTMENT_APPROVAL_API.md) and [verification report](STOCK_ADJUSTMENT_APPROVAL_IMPLEMENTATION_REPORT.md).

# Expiry and batch tracking — 26 December 2026

Issue 45 adds expiry monitoring and FEFO allocation with reservation checks through packing. All 117 checks passed. Development row fingerprints matched and eight migrations remain unchanged. See the [API guide](EXPIRY_BATCH_TRACKING_API.md) and [verification report](EXPIRY_BATCH_TRACKING_IMPLEMENTATION_REPORT.md). Pending review.

# Picking and packing — 26 December 2026

Issue 44 adds 15 operations from picking assignment to closed parcels. The 103 baseline checks and five new cases passed. Development fingerprints matched for 357 records and migration metadata. Existing roles need order and fulfillment permission synchronization. See the [API contract](PICKING_PACKING_API.md) and [implementation review](PICKING_PACKING_IMPLEMENTATION_REPORT.md). Dispatch remains a separate task.

# Orders and outbound preparation — 18 December 2026

Issue #43 adds ten order operations through picking readiness. All 103 checks passed on the final run. Development row fingerprints matched and eight migrations remain unchanged. Existing roles need explicit order grants before use. See the [API guide](ORDERS_OUTBOUND_API.md) and [review report](ORDERS_OUTBOUND_IMPLEMENTATION_REPORT.md). Changes remain local on 43-orders-outbound-processes.

# Inventory Management REST APIs — 14 December 2026

Ten operations cover inventory reads, grouped summaries, lots, movement history and internal transfers. All 95 checks passed sequentially. Eight applied migrations remain unchanged with zero drift. The implementation awaits review on inventory-management-rest-apis-Cyon. See the [API guide](INVENTORY_MANAGEMENT_API.md) and [verification report](INVENTORY_MANAGEMENT_IMPLEMENTATION_REPORT.md).

# Receiving & Putaway REST APIs — 10 December 2026

Issue #29 exposes the existing Stage 3 workflow through 16 authenticated method/path combinations on `29-receiving-putaway-rest-apis-Cyon`. Receipt lists/details, draft edits, assignment, cumulative receiving, final inspections, discrepancy reviews, putaway tasks and completion are integrated with existing audit/idempotency/inventory services. All 85 checks pass, including 17 new HTTP/PostgreSQL checks. Eight migrations remain unchanged with zero schema drift; 304 development records were unchanged during final verification. No schema/client regeneration or frontend work was needed. See [API documentation](RECEIVING_PUTAWAY_API.md) and [implementation report](RECEIVING_PUTAWAY_IMPLEMENTATION_REPORT.md). Work is local and uncommitted; policy limitations and client implementation remain documented.

# Issue #27 final review — 9 December 2026

Duplicate generated files were archived outside the repository and removed. The final sequential verification passes all 68 backend checks; eight migrations are applied with zero development schema drift. Original migrations and existing business/audit records are preserved. See [the final review](ISSUE27_IMPLEMENTATION_REPORT.md#final-cleanup-and-review--9-december-2026) for evidence, test-isolation caveats and remaining policy limitations. Changes remain uncommitted and unpushed.

# Master Data APIs — 8 December 2026

Issue #27 now implements authenticated master-data REST APIs on `27-master-data-rest-apis-Cyon`. Five CRUD/lifecycle resources, barcodes and scoped unit lookup are covered by 68 passing backend checks. The additive eighth migration preserves existing records and 36 application models. See [MASTER_DATA_API.md](MASTER_DATA_API.md) and [ISSUE27_IMPLEMENTATION_REPORT.md](ISSUE27_IMPLEMENTATION_REPORT.md). Frontend wiring, category/image catalogs and Stage 3 REST endpoints remain separate work. Changes await user review; nothing committed or pushed.

# Directory consolidation — 6 December 2026

The sole backend worktree is now `SP2-WHM-Backend` on main `b880ce1`. All recovery branches, private configuration and development data were preserved. The temporary integration directory was removed through Git after verification. Backend build/49 checks and four live frontend checks passed; database remains at seven migrations/36 tables with zero drift. See [LOCAL_RUNTIME_VERIFICATION.md](LOCAL_RUNTIME_VERIFICATION.md) for current startup commands and test caveats.

# Local runtime update — 5 December 2026

Backend main `b880ce1` now runs against the explicitly reset existing development database: 7 migrations, 36 application tables, six seeded accounts and two seller owners. All 49 backend checks passed in isolation; real development account/API checks passed. See [LOCAL_RUNTIME_VERIFICATION.md](LOCAL_RUNTIME_VERIFICATION.md) for results, limitations and startup commands. Historical database counts below predate this reset.

# Current integration update — 5 December 2026

The separate `integration/main-foundation` candidate now contains 36 models on main’s preserved six-migration history plus one guarded extension. See [the reconciliation report](SCHEMA_RECONCILIATION_REPORT.md) and [transition runbook](DATABASE_TRANSITION.md) for current validation and blockers. The historical audit below describes the original development database, not this candidate.

# Backend Progress — SiamHub WMS

Audit date: 4 December 2026 (Asia/Bangkok). Repository `SP2-WHM-Backend`, branch `feature/authentication-authorization`, HEAD `4ceda28`, plus existing uncommitted admin/security/test/config changes. This report describes the **running local branch** separately from remote `main` at `f4260a6`. No schema/application code was modified by this audit.

Status definitions: **COMPLETED** = verified end-to-end within the stated scope; **IMPLEMENTED** = code exists, but full integration/verification remains; **PARTIAL** = only part of the feature exists; **PREVIEW** = mock/browser-local behavior; **IN PROGRESS** = started but unfinished; **NOT STARTED** = no implementation found in the reviewed scope; **BLOCKED** = dependency prevents delivery; **UNVERIFIED** = insufficient evidence. A database model alone never means a completed feature.

## Stage-by-stage findings

| Area | Local database | Internal service | HTTP | Frontend | Conclusion |
| --- | --- | --- | --- | --- | --- |
| Stage 1 infrastructure/auth/RBAC | Models and migrations present | AuthService/AdminService | Mounted, permission checked | Connected account management | IMPLEMENTED; delivery/deployment/UAT gaps |
| Stage 1 audit | Append-only audit table | Security/domain audit | Read endpoint | Connected viewer | IMPLEMENTED |
| Stage 1 approvals | Generic request model | Receiving discrepancy review only | No approval endpoint | Preview | PARTIAL |
| Stage 2 owners/stores/products/barcodes/warehouse hierarchy | All 7 models present | Owner options and validation/lookup helpers, no general CRUD services | GET owners only | Association dropdown only; otherwise preview/missing | PARTIAL |
| Stage 3 receiving/inventory | 6 operational models + InventoryRequest | Rich transactional domain service | **No mounted Stage 3 endpoints** | Preview/placeholders | PARTIAL |
| Stage 4 orders/picking | Missing locally; six related models remote | Not found | Not found | Preview only | PARTIAL at team level; not operational |
| Stage 5 packing/shipping | Missing locally; five related models remote | Not found | Not found | Preview only | PARTIAL at team level; not operational |
| External integrations | No integration persistence found | Socket authentication + health proxy only | Health + FastAPI stub | Health only | PARTIAL / NOT STARTED by integration |

Sources: `src/app.ts`, `src/server.ts`, `src/auth/*`, `src/stage3/*`, `prisma/schema.prisma`; remote inspection `git show origin/main:prisma/schema.prisma` and `git show origin/main:src/app.ts`.

## Current PostgreSQL/schema audit

Read-only inspection of the local **development** database on 4 December found **26 public tables including migration metadata**, or **25 application tables**. This matches 25 local Prisma models. Public tables include 37 foreign-key constraints and 26 primary keys including metadata. Information-schema CHECK count is 135, which includes not-null representations; it is not a count of 135 business rules. Uniqueness is also enforced through indexes; it is not fully represented by the queried constraint categories.

| Group | Local Prisma models | Main relationships |
| --- | --- | --- |
| Identity/RBAC | User, Role, Permission, UserRole, RolePermission | User-role and role-permission join keys; User optional owner association |
| Control | AuditLog, ApprovalRequest | Actor/requester/approver references; receiving item optional unique approval |
| Stage 2 master data | ProductOwner, OnlineStore, Product, ProductBarcode, Warehouse, WarehouseZone, StorageLocation | Owner→stores/products; product→barcodes; warehouse→zones→locations |
| Receiving/stock | GoodsReceipt, GoodsReceiptItem, InventoryLot, InventoryBalance, StockMovement, PutawayTask | Receipt→items; product→lots; product/location/lot balances; movements and putaway reference product/receipt/location/user |
| Command safety | InventoryRequest | Unique command key with actor, operation, payload hash and result |
| Authentication | AuthSession, RefreshCredential, PasswordReset, AuthRateLimit | User sessions; session refresh family; user reset credentials; persistent limiter |

Applied local migrations, all finished and none rolled back:

1. `20261109181417_init`
2. `20261129160231_stage1_user_rbac_audit_approval`
3. `20261129164353_stage2_product_warehouse_management`
4. `20261130010000_stage3_receiving_inventory`
5. `20261201010000_authentication`

No pending migration relative to the **local checkout**. Remote main has three additional/different Stage 3–5 migration directories; those are not safely deployable “pending local migrations.” No full Prisma drift comparison or production database inspection was performed. Current local migrations were successfully applied to an empty isolated PostgreSQL 17 instance.

### Constraints and extensions

- Normalized case-insensitive email uniqueness, roles/permissions names and join-key constraints; User→owner RESTRICT; session channel restricted WEB/ANDROID.
- Product SKU unique **per owner**, barcode value unique; warehouse-zone uniqueness and location codes. Original ERD's apparent global SKU / unique owner annotation needs team confirmation.
- Composite lot/product references prevent mixing another product's lot; product/batch uniqueness; balance index uses PostgreSQL `NULLS NOT DISTINCT` for untracked lots.
- Nonnegative/allocated stock bounds, inspection quantity checks, positive movement/task quantities and legal states; append-only stock movements and security audit.
- Deferred ledger enforcement ties stored on-hand stock to signed movement history. Domain writes and audit/idempotency results commit together.
- Extensions beyond original ERD: receiving quantities/inspection condition/damage reason/finalization, warehouse/creator/notes/completion metadata, lot/reason movement data, inventory request replay, auth session/reset/rate-limit models, user owner/legacy-identity fields. These require schema reconciliation, not silent deletion.

Missing locally versus original ERD: **ImportBatch, Order, OrderItem, StockAllocation, PickTask, PickTaskItem, PackingSession, PackingItem, Parcel, HandoverDocument, HandoverParcel**. All 11 exist in remote-main Prisma schema, which has 31 models versus this branch's 25. Remote schema has 20 shared business models plus these 11; the local branch adds InventoryRequest and four authentication models. Remote schema presence does not establish deployment, controllers, services or verified migration compatibility.

### Development data and persistence evidence

7 users: 6 ACTIVE and 1 ENROLLMENT_REQUIRED. Role assignments: ADMIN 1, SUPERVISOR 2, OFFICE_STAFF 1, WAREHOUSE_STAFF 1, SELLER 2. Five role definitions and two product owners. Products=0, GoodsReceipts=0, InventoryBalances=0. No names, emails, hashes or credentials are included.

`scripts/seed-auth.mjs` requires explicit development opt-in and an externally supplied password, creates six intended development accounts and seller owners, skips existing accounts instead of overwriting passwords, and protects administrator bootstrap. `seedCatalog` deliberately does not overwrite existing role grants. No seed was run against the existing development database during audit.

Frontend user/account operations map to Prisma-backed APIs. Isolated integration tests confirm edits, soft-deactivation/restoration, ownership/role updates, session revocation, resets and receiving/inventory persistence. A current real-browser smoke confirmed API-authenticated reads but did not submit every mutation form. No live warehouse persistence is possible through the current web warehouse pages because their HTTP integration is absent.

### Migration and production readiness

The original Stage 1 migration transforms legacy UUID users, drops identity/role columns and adds required password_hash. It fails on populated legacy rows; the auth integration probe reproduces that safely. Side-by-side legacy import (`src/auth/legacy.ts`, `scripts/legacy-user-transfer.mjs`) preserves legacy metadata and enrolls users into a separately migrated target, but does not solve all external foreign-key mappings or certify a production cutover.

Remote Stage 3 migrations recreate overlapping local tables with different definitions. Reconcile shared model/field/state contracts and migration lineage on a disposable copy before any deployment. Never reset the existing database or blindly apply both histories. Production backup/restore, upgrades with real data, rollback/cutover procedures, capacity, least-privilege DB roles and monitoring remain UNVERIFIED.

## Exact mounted REST API inventory

Express inventory is exhaustive for this checkout: **28 method/path combinations** (25 auth/admin + 3 health). Source: `src/auth/http.ts` mounted under `/api` in `src/app.ts`. “IMPLEMENTED” below does not assert that each endpoint has a dedicated HTTP test. Authentication and authorization run inside services as well as middleware; scope/grant/self/last-admin constraints still apply after the listed permission gate. There is **no DELETE user endpoint**: soft deletion uses PATCH status.

| Module | Method | Endpoint | Purpose | Authentication | Permissions / restrictions | Frontend integration | Testing | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Health | GET | /api/health | Backend liveness | Public | None | Health component | Core + live | IMPLEMENTED |
| Health | GET | /api/db-health | Prisma/PostgreSQL probe | Public | None | Health component | Core + live | IMPLEMENTED |
| Health | GET | /api/ai-health | FastAPI health proxy | Public | None | Health component | Core + live | IMPLEMENTED |
| Auth | POST | /api/auth/login | Create session | Credentials + channel/origin | Eligible active account | Login | HTTP + service + isolated browser API login | IMPLEMENTED |
| Auth | POST | /api/auth/refresh | Rotate refresh/access | Refresh cookie (web) / body token (Android) | Valid session/channel | Session restore | HTTP + service + browser restoration | IMPLEMENTED |
| Auth | POST | /api/auth/logout | Revoke current session | Refresh/bearer when supplied; channel | Own session | Logout | HTTP/service | IMPLEMENTED |
| Auth | POST | /api/auth/logout-all | Revoke all own sessions | Bearer + channel | Own account | My Account | Service + component | IMPLEMENTED |
| Auth | GET | /api/auth/me | Current safe identity | Bearer | Own account | Session/profile | HTTP + component | IMPLEMENTED |
| Auth | POST | /api/auth/change-password | Verify current/change password | Bearer + channel | Own account | My Account | Service + component | IMPLEMENTED |
| Auth | POST | /api/auth/forgot-password | Generic reset request | Public + channel/rate limit | Eligible account internally | Forgot form | HTTP/service | IMPLEMENTED |
| Auth | POST | /api/auth/reset-password | Consume single-use reset | Reset token + channel/rate limit | Eligible account internally | Reset form | Service + frontend auth tests | IMPLEMENTED |
| Users | GET | /api/users | Paginated ID/name/email/status search | Bearer | users.read | User table | HTTP + service + component + browser list | IMPLEMENTED |
| Users | POST | /api/users | Create enrollment account | Bearer | users.create + users.assign_roles; grant/owner limits | Create user | Service + component | IMPLEMENTED |
| Users | GET | /api/users/:id | Safe user details | Bearer | users.read | No direct caller; list supplies edit data | Service; standalone HTTP unverified | IMPLEMENTED |
| Users | PATCH | /api/users/:id | Atomic identity/roles/owner/status edit | Bearer | users.update; assign_roles for roles/owner; deactivate for status | Edit dialog | Service + component | IMPLEMENTED |
| Users | PATCH | /api/users/:id/status | Deactivate or restore | Bearer | users.deactivate; protected-account rules | Delete/restore actions | Service + component | IMPLEMENTED |
| Users | PUT | /api/users/:id/roles | Replace role assignment | Bearer | users.assign_roles + grant restrictions | No direct caller; combined PATCH used | Service; standalone HTTP coverage incomplete | IMPLEMENTED |
| Users | GET | /api/users/:id/owners | Read account owner association | Bearer | users.read | No direct caller | Service; standalone HTTP unverified | IMPLEMENTED |
| Users | PUT | /api/users/:id/owners | Set at most one owner | Bearer | users.update + users.assign_roles | No direct caller; combined PATCH used | Service; standalone HTTP unverified | IMPLEMENTED |
| Users | POST | /api/users/:id/reset-password | Request enrollment/reset delivery | Bearer + rate limit | users.update + manageable-account checks | Set/Reset Password dialog | HTTP/service + component | IMPLEMENTED |
| RBAC | GET | /api/roles | List roles/grants | Bearer | roles.read | Role section and user form | Service + component | IMPLEMENTED |
| RBAC | GET | /api/roles/:id | Read one role | Bearer | roles.read | No direct caller | Shared service; standalone HTTP unverified | IMPLEMENTED |
| RBAC | POST | /api/roles | Create custom role | Bearer | roles.manage + grant restrictions | Create role dialog | Service + component | IMPLEMENTED |
| RBAC | PATCH | /api/roles/:id | Edit role metadata | Bearer | roles.manage; system-role restrictions | No direct caller | Service path; standalone HTTP unverified | IMPLEMENTED |
| RBAC | PUT | /api/roles/:id/permissions | Replace grants/revoke affected sessions | Bearer | permissions.manage + roles.manage + grant limits | Role permissions editor | Service + component | IMPLEMENTED |
| RBAC | GET | /api/permissions | List permission catalog | Bearer | permissions.read | Role section | Service + component | IMPLEMENTED |
| Owners | GET | /api/owners | List scoped active owner options | Bearer | owners.read + seller scope | User association selector | Service isolation + component | IMPLEMENTED |
| Audit | GET | /api/security-audit | Paginated security audit | Bearer | audit.read | Latest-25 viewer | Service + component | IMPLEMENTED |

No direct frontend caller means an API exists but the current UI uses another route or does not expose that function; it does not justify deleting that API. Most administrator component tests mock transport, with real persistence covered separately by service/HTTP tests.

FastAPI is a separate service: public `GET /health` returns service health; `POST /analyze` validates product_id/description and returns “AI model not implemented yet.” The latter is a **PARTIAL stub**, not model inference. No authentication middleware is present on this AI service; local Compose binds it to loopback. Do not expose it publicly without an agreed boundary. Express has only the AI health proxy, not an analyze proxy.

### Internal services without routes

`src/stage3/service.ts` implements `createReceipt`, `importReceipts`, `updateDraft`, `assignReceipt`, `receive`, `reviewDiscrepancy`, `completeReceiving`, `cancelReceipt`, `createPutaway`, `assignPutaway`, `completePutaway`, `transfer`, `adjust`, `listReceipts`, `getReceipt`, `listPutaway`, `resolveBarcode`, `inventory`, `movements`.

`src/auth/stage3.ts` provides `authorizedStage3`, deriving identity from a real session, rechecking permissions in domain transactions and resolving seller ownership from the database. It explicitly mounts no routes. Any routes suggested in older docs are **proposals only**. Missing HTTP modules include master-data CRUD; receiving/import/inspection/assignment/approval; putaway; barcode lookup; inventory/lots/movements/transfers/adjustments; reports/export; all outbound/picking/packing/shipping; messages/courier/integration jobs. The live health/core tests also ensure unimplemented business endpoints do not report success.

## Stage 3 business readiness

- Draft/pending receipts and atomic import validate owner, warehouse, SKU, integer quantities and duplicate references; draft-only editing and guarded cancellation.
- Active Warehouse Staff assignment; only assigned staff inspect. Absolute cumulative inspected quantities prevent accidental additive replays. Accepted+rejected+damaged equals received. Final discrepancy/damage/condition exceptions require supervisor approval and prevent self-review.
- Product-specific lot/expiry requirements and barcode resolution scoped to receipt; wrong batch, expired acceptance and invalid state transitions rejected.
- Receiving stages stock; available on-hand increases through putaway with validated destination/capacity/scan/assignee. Multiple tasks support partial putaway; individual tasks complete atomically.
- Transfers and signed adjustments reject negative/allocated-stock consumption and require reasons. Append-only movements, balance ledger, audit and request replay are transactional.
- Idempotency key binds actor/operation/payload. One PostgreSQL advisory transaction lock serializes Stage 3 writers. Concurrent duplicate/completion tests pass, but this is not high-throughput scalability evidence.
- Inventory/receipt/movement reads filter/page and apply seller scope. Lot-aware availability excludes expired lots. Bangkok calendar expiry and low-stock calculations tested. No push alert scheduler, FEFO allocator or physical damage/quarantine/disposal workflow.
- Finalized inspection correction/reopening, expired stock awaiting putaway, photos, returns/disposal and client policy decisions remain incomplete. Receiving-damaged totals are not current damaged-bin balances. Large-data aggregation/performance needs work.

## Authentication/security

`src/auth/security.ts`, `service.ts`, `admin.ts`, `http.ts`, `socket.ts` implement Argon2id salted passwords (19,456 KiB memory, time cost 2), minimum 12 / maximum 128 characters, opaque random access/refresh/reset credentials stored as digests, current DB permission reloads, rate limits, safe error envelopes and append-only auditing.

Access expires after 15 minutes. Normal session absolute lifetime 7 days / idle 1 day; remember-me 30 days / idle 7 days. Refresh rotates and reuse revokes its family. Web uses HttpOnly SameSite=Strict refresh cookies and explicit origin/client checks; production requires HTTPS origins and secure cookies. Access token is in frontend memory, not browser-local auth storage. Android receives refresh credentials in JSON and must implement secure device storage. Channel selection is not device attestation.

Multiple internal roles union permissions; Seller is exclusive and requires one active owner. Delegated account management cannot grant privileges beyond its authority. User deactivation and relevant role/owner/password changes revoke sessions. Own-active-account and last-active-administrator protections are tested. Restore honors enrollment state for accounts lacking a password. No password hashes/reset tokens are returned in user list/detail responses.

Socket.IO verifies tokens on connection, rechecks on each incoming event and every five seconds, maintains server-derived user/owner rooms and disconnects invalid sessions. **No messaging/notification business event implementation exists.** Future sensitive broadcasts must consider the revocation interval and authorize their data, not assume room membership alone is sufficient.

Production reset email is missing: `src/auth/delivery.ts` only supports an explicit private development mailbox and refuses it in production. Two-factor flag exists but MFA workflow does not; such accounts fail closed. PIN hash is a schema field, not a working PDA PIN login. Deployment, proxy trust/rate-limit tuning, secret rotation, retention/cleanup jobs, monitoring, third-party security review and production UAT remain outstanding.

## Android PDA readiness

| Capability | Current foundation | Still required |
| --- | --- | --- |
| Warehouse login/refresh/logout | Same PostgreSQL auth with ANDROID channel; tested web rejection | Native secure storage, lifecycle, network errors, device policy |
| Barcode/receiving/inspection | Receipt-scoped lookup and assigned staff domain operations | HTTP DTOs, validation/error contracts, scanner integration |
| Putaway/task assignment | Domain assignment/completion and scope | Task query/detail endpoints, mobile workflows, retry/offline rules |
| Inventory updates | Transactional/idempotent server domain | Exposed authenticated commands and server-authoritative mobile UI |
| Picking/packing | Remote models only | Services, scans, allocation rules, APIs, native UI and tests |
| Native application | No source provided | Actual project/build/hardware acceptance; status UNVERIFIED |

Do not let the PDA send a trusted actor ID; derive it from verified access tokens. Agree integer IDs, timestamps, cumulative inspection counts, idempotency-key persistence and error envelopes before integration. Warehouse-only web rejection must remain intact.

## Integrations

BigSeller, FlowAccount and courier tracking: no implemented clients, credentials flows, webhooks, reconciliation jobs or integration tests found in either current app or inspected remote backend source. Socket security and connection: implemented; business messages: absent. FastAPI container/health: working; analyze: placeholder; trained/hosted models, datasets, inference/evaluation and AI product features: not found.

## Current test evidence

| Check | Current audit result |
| --- | --- |
| Frontend ESLint | Passed |
| Frontend TypeScript + production build | Passed (`npm run build`); production credential guard passed |
| Frontend standard tests | 144 passed, 0 failed, 4 opt-in tests skipped |
| Frontend opt-in live health/socket tests | 4 passed, 0 failed, 0 skipped against isolated audit backend; combined unique frontend total **148 passed** |
| Backend TypeScript + core tests | Passed; **7 passed**, 0 failed, 0 skipped |
| Authentication/PostgreSQL integration | **26 passed**, 0 failed, 0 skipped in fresh isolated database, run before Stage 3 |
| Receiving/inventory PostgreSQL integration | **13 passed**, 0 failed, 0 skipped after authentication suite |
| Prisma schema validation | Passed |
| Fresh migration deployment | All 5 local migrations applied successfully to new isolated PostgreSQL 17 database |
| Docker Compose configuration | Passed (`docker compose config --quiet`) |
| Live development health | `/api/health`, `/api/db-health`, `/api/ai-health` returned success |
| Browser smoke | Isolated backend/API login + session restoration, profile at 1440/390 widths without overflow, users table rendered, inventory placeholder confirmed |
| npm audit: frontend | **4 affected packages: 1 critical, 3 high**; not fixed during audit |
| npm audit: backend | 0 reported vulnerabilities |
| Historical `tests/database-check.mjs` | Not run: fixed old Stage 1–2 database/14-table/3-migration assumptions; superseded for current scope by fresh migration and integration checks |

Initial backend core run had 5 loopback-listen `EPERM` failures in the sandbox; the authorized rerun passed all 7. An initial **parallel** integration invocation produced 28 passes and 11 failures: Stage 3 fixtures create roles without grants while `seedCatalog` deliberately preserves existing roles. On a fresh database, running authentication first and Stage 3 second passed all 39. This is a reproducible test-isolation/order limitation, not evidence that arbitrary parallel execution is safe. Do not conceal these initial failures or repair real role grants merely to make tests pass.

The PostgreSQL adapter emitted a warning about concurrent `client.query()` calls becoming unsupported in pg 9. No application source was changed. Browser smoke did not exercise every form, role or destructive action; full browser-to-database mutation coverage and client UAT remain outstanding. Frontend component tests commonly mock transport; backend integration tests independently verify PostgreSQL writes. The audit did **not** write through frontend forms into the existing development database.

Reports elsewhere: [project audit](../../SP2-WHM-Frontend/docs/PROJECT_PROGRESS_REPORT.md), [roadmap](../../SP2-WHM-Frontend/docs/DEVELOPMENT_ROADMAP.md). The npm audit is not a Python/container vulnerability scan. No current production environment was verified.
