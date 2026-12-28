# Issue #29 — Receiving & Putaway implementation report

Review date: 10 December 2026 (Asia/Bangkok).
Branch: `29-receiving-putaway-rest-apis-Cyon`; starting commit `3c17a0b`.
Status: implemented and verified locally; no commit, push or merge.

## Audit findings

The branch started clean. The prior sequential baseline on the same main foundation passed 68 checks: core 7, authentication 26, Master Data 18, Stage 3 13, migration/transfer 4.

Existing `src/stage3/service.ts` already implements receipt creation/draft editing, assignment, cumulative inspections, lot/expiry validation, discrepancy approvals, receiving finalization, cancellation, task allocation/assignment/completion, stock balances and movements, audit logging and idempotency. The authenticated adapter rechecks the session and permission inside each transaction. Most of the requested domain logic therefore needed exposure and targeted hardening, not replacement.

The eight existing migrations provide all necessary receipt, inspection, putaway, lot, balance, movement, audit and idempotency fields. Master Data provides active seller/product/warehouse/zone/location validation and uses compatible advisory lock ordering. The teammate's Stage 3–5 models/migrations are retained. Order, picking, packing and shipping operational services/routes are not implemented on this branch; their schema and historical migration/transfer checks remain covered. No unrelated outbound implementation was added.

Missing pieces were Receiving HTTP routes, task detail retrieval, richer list queries, explicit SKU scanning, receipt progress summaries and REST integration tests. Lifecycle validation also needed to cover stock-ingress boundaries after receipt creation.

## Implemented work

- Added 16 authenticated method/path combinations. The complete endpoint/permission table, examples, response shapes, validation and client guidance are in [RECEIVING_PUTAWAY_API.md](RECEIVING_PUTAWAY_API.md).
- Mounted the Receiving router after existing authentication and Master Data middleware, preserving origin restrictions, error formatting and security headers.
- Reused the trusted Stage 3 adapter and existing mutations; no request-supplied actor or role is trusted. All writes require a validated Idempotency-Key.
- Added bounded receipt search/filter/sort/pagination and task filters/pagination; kept the internal numeric `listPutaway(actor, page, pageSize)` contract compatible.
- Added scoped task details and receipt SKU/barcode lookup. Assigned PDA users receive their destination and product information without broader Master Data permissions.
- Added receipt progress totals for expected/received/accepted/damaged/rejected/planned/stored/awaiting/unassigned quantities.
- Exposed provisional `/receive` and final `/inspect` commands, discrepancy review, receiving finalization and task creation in addition to the proposed basic routes. These are needed to make the existing workflow usable end to end.
- Added active-master checks inside draft updates, inspection, receiving completion, task creation and task completion. Destination zone/location/warehouse validation and capacity reservation remain shared with the inventory service.
- Kept current permissions, multi-role policy, owner associations, global reference uniqueness and workflow states unchanged.

## Endpoint inventory

| Method | Path |
| --- | --- |
| POST / GET | `/api/receipts` |
| GET / PATCH | `/api/receipts/:id` |
| POST | `/api/receipts/:id/assign` |
| POST | `/api/receipts/:id/receive` |
| POST | `/api/receipts/:id/inspect` |
| POST | `/api/receipts/:id/complete` |
| POST | `/api/receipts/:id/cancel` |
| GET | `/api/receipts/:id/product-lookup` |
| POST | `/api/receipt-items/:id/review` |
| POST / GET | `/api/putaway-tasks` |
| GET | `/api/putaway-tasks/:id` |
| POST | `/api/putaway-tasks/:id/assign` |
| POST | `/api/putaway-tasks/:id/complete` |

## Workflow and inventory consistency

`DRAFT → PENDING → ASSIGNED → RECEIVING`, with `AWAITING_APPROVAL` when final inspection finds discrepancies. Receiving completion requires every item final and every required decision recorded. Positive accepted stock transitions to `READY_FOR_PUTAWAY`; otherwise the receipt completes. Task creation transitions to `PUTAWAY_IN_PROGRESS`; storing all accepted stock completes the receipt. Cancellation only applies before receiving/inspection begins.

Received quantity always equals accepted + damaged + rejected. Partial receiving is a cumulative snapshot, not an increment. Shortages, excess and other discrepancies cannot silently finalize. Supervisor rejection converts accepted quantity to rejected quantity. Printed expiry dates use the existing Asia/Bangkok rule; expired/non-good goods cannot become accepted stock.

RECEIVING movements record accepted goods arriving but do not modify balances. Only successful task completion adds sellable inventory and a PUTAWAY movement. Partial putaway uses multiple full tasks, including multiple locations. Tests verify no pre-putaway increase, exact final stock, one shared balance under concurrent distinct tasks, one stock increase under repeated completion, and full rollback of balance/movement/task/request-ledger changes when audit writing fails.

## Database preservation

No schema change, new migration, migration rewrite, Prisma upgrade or client regeneration was needed. All eight applied migration checksums match disk and their SQL files match starting commit `3c17a0b` byte-for-byte. Prisma validation succeeds, migration status is up to date and schema drift is zero. The database retains 36 application tables with validated constraints.

All business writes for verification ran on the guarded isolated PostgreSQL server at port 55438. Development database access for this issue was read-only: no login/session writes, seeding, transfer, reset, stock overwrite or record deletion. A final private row-fingerprint snapshot and comparison covered **304 records across all 36 development tables**, with no changes during that verification window. This is the current record count, not the older Issue #27 migration's 259-record baseline. No private row contents were put in documentation.

The existing populated historical-main migration reconciliation restrictions are unchanged. `DATABASE_TRANSITION.md` requires no update because schema and supported transition histories did not change.

## Security verification

- Missing/revoked sessions fail; Android login, assigned receipt reads, logout and denied replay were tested through real HTTP against isolated PostgreSQL.
- Existing permissions and domain roles both apply. Office Staff creation/editing, supervisor assignment/review and assigned Warehouse Staff inspection/completion are enforced. No operational administrator override was silently added.
- Seller queries remain owner-scoped; foreign receipt IDs and product lookups are hidden and foreign owner filters rejected. Seller writes and putaway access are denied under canonical grants.
- Strict fields and numeric/path/query bounds reject mass assignment, invalid IDs, unsupported statuses/sorts and duplicate query values. Product identity can be confirmed with exactly one SKU or barcode.
- Assignee and destination restrictions are checked; inactive staff/masters and foreign warehouse destinations cannot receive stock.
- Existing transaction advisory locks serialize writers and match Master Data/security lock ordering. Idempotency binds actor, operation and validated payload; changed-payload reuse and new-key duplicate completion fail.
- Audit entries preserve actors, timestamps and historical inspection/review/task changes. No broad audit permission or sensitive credential fields were exposed by the new routes.
- Unexpected errors retain the sanitized envelope; fault injection verified rollback. Credential scan and final Git checks exclude private environment/account files and generated/build artifacts.

## Test results

| Check | Final result |
| --- | --- |
| Production build / strict TypeScript | Passed |
| Core validation/health | 7 passed |
| Authentication, authorization, administration | 26 passed |
| Master Data HTTP/PostgreSQL | 18 passed |
| Existing Receiving/Inventory services | 13 passed |
| Foundation/migration/transfer preservation | 4 passed |
| New Receiving/Putaway HTTP/PostgreSQL | 17 passed |
| **Total** | **85 passed; zero final failures/skips** |
| Prisma schema validation | Passed |
| Development migration status | 8 applied; up to date |
| Development schema drift | Zero |
| Existing migration/generated-client changes | None |
| Development backend / DB / AI health | 200 / 200 / 200 |
| New live development routes without authentication | 401 / 401 |
| Development record fingerprint comparison | 304 unchanged |
| Whitespace / unwanted generated duplicates | Clean |

New tests cover creation, inactive/foreign masters, duplicate references, query validation, seller and assignment scope, CSRF, draft/cancellation rules, SKU/barcode validation, cumulative receiving, quantity reconciliation, damage/approval, shortages/overages, lot/expiry, partial multi-location putaway, reassignment, inactive destinations, concurrent replay/distinct tasks, ledger/stock uniqueness, audit rollback and Android session revocation.

Tests used real HTTP listeners and PostgreSQL; health dependencies in isolated app fixtures are injected so tests do not depend on the development AI process. Development health endpoints were checked separately. Fault injection affects only the test Prisma extension; no mock database or failure switch was introduced into production.

Initial verification found an existing test's expected barcode error message had changed; the original barcode wording was preserved, and the Stage 3 suite then passed. The Android test initially omitted the required client-channel logout header; the test was corrected to the existing protocol. A sandbox-only localhost listener failure was rerun with authorized local socket access. No test assertions were weakened. The existing pg concurrent-query deprecation warning remains; there is no configured lint/ESLint command. Suites ran sequentially to avoid existing shared-fixture interference.

## Files

Created:

- `src/stage3/http.ts` — authenticated routes, strict HTTP contracts and progress summaries.
- `tests/receiving.integration.mjs` — real HTTP/PostgreSQL and concurrency/rollback tests.
- `docs/RECEIVING_PUTAWAY_API.md` — endpoint and integration contract.
- `docs/RECEIVING_PUTAWAY_IMPLEMENTATION_REPORT.md` — this report.

Modified:

- `src/stage3/service.ts` — lifecycle checks, SKU confirmation, list queries and scoped task details.
- `src/stage3/validation.ts` — scan fields and bounded receipt/task list schemas.
- `src/auth/stage3.ts` — adapter documentation only.
- `src/app.ts` — router mounting.
- `package.json` — `test:receiving` script only; no dependency/lockfile changes.
- `docs/BACKEND_PROGRESS.md` — current implementation status.

No frontend, Android, Prisma schema/generated client, migrations, role catalog, seller model or unrelated project changes.

## Acceptance and remaining work

| Acceptance criterion | Result |
| --- | --- |
| Authorized receipt creation/retrieval | Passed |
| Assigned Warehouse Staff receiving/inspection | Passed |
| Accepted/damaged/rejected validation | Passed |
| Valid destination task assignment | Passed |
| Stock available only after putaway | Passed |
| Duplicate processing prevention | Passed |
| Accurate append-only movements and audit | Passed |
| Seller-level isolation | Passed |
| Existing auth/Master Data functionality | Regression passed |
| Database record/migration preservation | Verified |
| Implementation-related tests | All passed |
| Frontend/Android API documentation | Complete |

Frontend and Android application implementation remain outside scope. Consumers must implement authenticated requests, stable retry keys, cumulative snapshots, server-driven status gates and refresh after mutations. Reuse existing Master Data for office/supervisor forms and assigned task details for Warehouse Staff scans.

Pending decisions remain documented: non-draft receipt edits, expected arrival date fields, global reference uniqueness versus seller scope, multi-lot items, partial single-task completion/replanning, quarantine/disposal, expired accepted stock recovery and warehouse membership. The existing restrictions are preserved; no unsupported mappings or policy grants were invented.

Final Git state: issue branch remains at `3c17a0b` with only the listed local modifications/new files, no generated duplicates and clean whitespace checks. Nothing staged, committed, pushed or merged. Backend runs on port 5050; PostgreSQL and AI services remain unchanged. The isolated test server is stopped after verification with its data retained.
