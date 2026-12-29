# Consolidation verification · December 29, 2026

## Final location verification

This run supersedes the temporary enum experiment below. The fresh siamhub_review592 target and populated reconcile_a6bc57ab3be0 target both matched the canonical Prisma schema after 16 migrations. The clone comparison covered all 51,249 rows in 36 original tables. The sole projected change was the type of 2,354 verified test storage locations. No ambiguous rows. Codes, IDs, all 691 balances, 4,194 physical units, 805 reserved units, 206 approval relationships and 9,672 audit records were preserved. Development fingerprints matched all 388 application and eight migration rows.

Sequential execution of the twelve scripts listed below on the fresh target passed 137 checks. Four additional tests cover Master Data accepting physical BIN-prefixed codes while rejecting BIN as a type, staging and quarantine transfers, putaway and allocation restrictions, and eligibility rechecks during picking and packing. The corresponding suite counts are 19, 9, 9 and 9 respectively. All other counts remain unchanged. TypeScript, build, Prisma validation and whitespace checks passed.

Frontend lint and production build passed. A live test startup overlapped a backend build that cleared dist. Running the frontend after the backend builds completed passed all 161 tests across 16 files on Node 26. Live inventory list, product detail and notifications returned HTTP 200. The web test checks physical code and operational type separately. The pg deprecation warning remains. The populated clone was reserved for preservation verification, with write suites confined to a different isolated target.

## Earlier BIN-inclusive experiment on refactor/backend-consolidation

- Fresh isolated database siamhub_review581 applied all 16 original branch migrations and returned zero modeled drift. The same twelve suites below ran sequentially again, 133 passed, zero failed or skipped. Build, TypeScript no-emit and Prisma validation passed.
- Populated fixture siamhub_stage3 at eight migrations was cloned. The final rehearsal reconcile_a175b0824e7b passed the transactional transfer and migration status checks. Exactly 51,249 rows across 36 legacy application tables matched all original column values and multiplicities. No source rows were deleted. The original ledger remains separate.
- Verified 175 discrepancy item links and 31 adjustment balance references. All 691 balances matched, with 4,194 physical units, 805 allocated and zero invalid balances. Preserved 248 allocations, 1,344 movements and 9,672 audit rows.
- Preserved 6,618 users, 6,618 user-role rows, 34 roles, 59 permissions, 218 role-permission rows, 1,629 sessions and 1,745 refresh credentials. Original account and session fields were compared without printing values.
- All 2,354 BIN labels survived verbatim. Repository diff on the populated target returned exit 2 as expected. Diff against an otherwise identical temporary schema including BIN returned zero. This test covers data preservation, not business eligibility of BIN or a regenerated client. Regression suites ran on the canonical fresh target, not against the preserved clone.
- First copy verification encountered PostgreSQL 42883 because JSON lacks equality for EXCEPT ALL. The transaction rolled back. Comparing original columns as text resolved this. A separate development comparison initially refused the inherited test port. Rerunning from the normal environment matched all 388 development application rows and the migration ledger across 37 tables.
- Direct in-place migration 10 remains incompatible. See DATABASE_RECONCILIATION_REPORT.md for the tested alternative and rollout conditions.

## Consolidation baseline

Backend Node 22.14.0. Ran npx --no-install tsc --noEmit, npm run build and npx --no-install prisma validate successfully. No backend lint script. On a fresh isolated PostgreSQL database, ran prisma migrate deploy and prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code. No modeled difference. prisma migrate status on the isolated 16-migration target was current.

For reproduction use an empty dedicated local rehearsal database on port 55438 matching tests/isolated-database.mjs. Set DATABASE_URL, STAGE3_DATABASE_URL and FOUNDATION_DATABASE_URL to that target before loading the app. The foundation suite needs database creation rights on this isolated server. Run npm run followed by each script below in order. Do not point tests at development.

| Script | Final passes |
|---|---:|
| test:fulfillment | 8 |
| test | 11 |
| test:auth | 26 |
| test:master-data | 18 |
| test:stage3 | 13 |
| test:receiving | 17 |
| test:foundation | 5 |
| test:inventory | 8 |
| test:orders | 8 |
| test:expiry | 6 |
| test:adjustments | 10 |
| test:foundation-api | 3 |
| Total | 133 |

Zero failed or skipped in the final sequential run. Includes notification and inspection checks, seller isolation, allocation, fulfillment and stock adjustment regressions. An intermediate run rejected valid empty inbound drafts. Added owner validation for the empty case. One intermittent numeric user search matched seven timestamped email addresses. Alphabetic test suffixes eliminated the collision without changing production search or weakening assertions. Targeted and fresh full reruns passed.

Frontend npm run lint and npm run build passed, including the production preview marker check. Node 22.14.0 lacked the Zstandard API required by installed undici and failed to initialize ten Vitest workers. Used the installed Node 26.8.2 to run node node_modules/vitest/vitest.mjs run with VITE_INTEGRATION_API_URL pointing to an isolated backend and SIAMHUB_TEST_ACCESS_TOKEN supplied in memory. All 161 tests in 16 files passed, including backend, database and AI health and authenticated Socket.IO readiness. Authenticated HTTP inventory list, conditional product detail and notification smoke script exited successfully. No manual cross-browser or production deployment certification. A pg concurrent-query deprecation warning warrants investigation before updating pg.

Development comparison used sorted SHA-256 hashes of each row serialized as PostgreSQL JSONB per table. All 388 application records across 36 tables and eight migration ledger rows matched, including 30 sessions. No grants, migration deployment or account edits on development. Isolated test databases retained. Git whitespace checks passed. No generated Prisma duplicate files ending in space-2.ts.

Fresh and supported populated upgrades passed. The incompatible populated warehouse rehearsal failed at migration 10. See DATABASE_RECONCILIATION_REPORT.md before any rollout. Passing application tests do not remove that blocker.
