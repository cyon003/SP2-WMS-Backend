# Backend cleanup review — 28 December 2026

Scope is SP2-WHM-Backend on `46-stock-adjustment-approval-Cyon`, HEAD `861d036`. The starting working tree already contained Issue 46. The comparison below includes that work on both sides. A Git diff against HEAD also includes the earlier implementation.

## What changed

- Added `src/stage3/http-input.ts` for strict positive decimal IDs, empty input checks, idempotency headers and conversion of selected query parameters. Removed repeated validators from the receiving, inventory, order, fulfillment and adjustment routers and adjustment validation. Each router retains its own fields. Unknown fields still reach the original strict validators.
- In `src/stage3/service.ts`, removed duplicate warehouse, zone, location and receipt checks already expressed in the Prisma query. The inventory projection requests only relevant receipt quantities, batch fields and completed putaway quantities. Each balance reuses its classification for filtering, display and availability. The case-sensitive batch check remains to preserve literal substring behavior.
- In `src/adjustments/service.ts`, grouped the page's ordered audit entries by request ID once. Previously each row scanned every event for the page. The same history validation and chronological ordering apply. No audit entry was removed.
- No files, folders, packages, tests or migrations were removed. No confirmed project-owned temporary files, backups, duplicate generated files or empty obsolete directories were found. No debug statements warranted deletion. CLI summaries, startup information and health dependency errors serve operational purposes.

## Measurements

Counts use tracked and non-ignored untracked files. TypeScript statistics include handwritten files under src and exclude generated Prisma code, tests and build output. The two additional files are the shared input module and this report.

| Metric | Before | After |
|---|---:|---:|
| Repository files | 146 | 148 |
| Handwritten TypeScript files | 28 | 29 |
| Handwritten TypeScript lines | 5,561 | 5,564 |
| Handwritten TypeScript bytes | 208,946 | 208,739 |
| Copies of the same decimal ID schema in the five workflows | 5 | 1 |
| Express route registrations | 108 | 108 |
| Direct runtime and development dependencies | 18 | 18 |

The before/after Express snapshots matched in registration order, relative paths, HTTP methods and handler counts. Router mount points were unchanged by cleanup. A local import scan resolved 274 relative references, including literal dynamic imports. TypeScript also checks unused locals and parameters. No performance benchmark was run.

## Retained after review

- npm ls --depth=0 resolved the declared packages. Socket.IO client is dynamically loaded by authentication tests. PostgreSQL and Prisma packages support adapters, generated code, transfer tools and tests. Types, tsx, TypeScript and Prisma CLI support development. Overrides and the lockfile remain intact. The Python pins support the FastAPI container and its runtime dependencies.
- The legacy import service, transfer scripts, history checksums and SQL fixtures support documented migrations and regression scenarios. The historical database-check script assumes an older isolated schema. It is retained for historical verification and excluded from the current suite.
- Docker Compose, the AI Dockerfile, Python package marker, generated client and environment templates are intentional. Ignored developer configurations, private environment files, local dependency trees and Python environment were left alone. The normal build refreshes dist.
- No standalone application package entry at index.js exists despite package metadata. The backend starts via npm start using dist/server.js. Confirm packaging expectations before changing metadata. Keep the older cleanup report and implementation reports as historical records.

## Remaining decisions

Broad inventory searches still aggregate before pagination. Adjustment history still depends on retained append-only audit events. Moving aggregation into SQL or adding typed adjustment history needs a separate review. Existing Issue 46 permission synchronization requires explicit approval. No new permissions were granted to development accounts. Trusted legacy stock correction calls remain internal. The cleanup changes no production authorization or business policy.

## Final verification

The following npm scripts ran sequentially. Database writes used the guarded isolated PostgreSQL fixture on port 55438.

| Script | Passed |
|---|---:|
| test | 11 |
| test:auth | 26 |
| test:master-data | 18 |
| test:stage3 | 13 |
| test:receiving | 17 |
| test:foundation | 4 |
| test:inventory | 8 |
| test:orders | 8 |
| test:fulfillment | 8 |
| test:expiry | 6 |
| test:adjustments | 10 |
| **Total** | **129** |

No failures or skips. TypeScript no-emit check, production build, Prisma validation, migration status and schema diff passed. All eight migrations are current with zero drift. No changes to schema, migrations, generated client, package lock or test files during cleanup. Git whitespace checks passed. No dedicated lint script is configured.

Read-only repeatable-read snapshots on development port 5433 compared sorted SHA-256 fingerprints of complete JSONB rows for 357 application records across 36 tables and eight migration rows. All matched.

The tests and route comparison provide regression evidence for existing HTTP contracts. No separate live frontend, Android, FastAPI or shipping end-to-end run was performed. Ready for local commit review. Merge remains subject to team review and the target branch's integration checks. No commit, push or merge was performed.
