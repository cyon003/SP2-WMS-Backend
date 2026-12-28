> Directory update, 6 December 2026: the official runtime directory is now `SP2-WHM-Backend`. Configuration and private account credentials were preserved. The startup commands below use the consolidated directory.

# Local runtime verification — 5 December 2026

## Result and scope

The explicitly authorized local development reset completed successfully. Backend `main` at `b880ce1` matches fetched `origin/main`. Existing records were intentionally erased; no backup, transfer, replacement development database, container or volume was created. The original `sp2-whm-backend-db-1`, `siamhub_wms`, user `siamhub`, localhost port 5433 and `sp2-whm-backend_postgres_data` volume were reused.

PostgreSQL 17.11 now has **7 successfully applied migrations, 36 application tables (37 including `_prisma_migrations`), 36 Prisma models, 57 foreign keys and 4 custom triggers**. All applied migration checksums match repository files. Prisma validation, generation, migration status and zero-drift comparison pass. No duplicate-table errors or unvalidated constraints were found. The teammate's migration files were not changed.

Only one SiamHub PostgreSQL container remains running: the development container on 5433. The previously existing isolated test container on 55438 was temporarily started, used only for guarded automated fixtures, and stopped afterward. Its retained databases are inactive. No unrelated Docker/Redis projects were modified.

## Private configuration and accounts

The missing backend `.env` was created from the original local configuration, validated against the actual server and saved with mode 0600. It is Git-ignored. The frontend's ignored `.env.local` explicitly selects `VITE_AUTH_MODE=backend` and `VITE_API_URL=http://localhost:5050`.

The existing seed script created six active users, five canonical roles, 42 permissions, user-role links and two distinct seller owners. A cryptographically random development-only password was supplied through the process environment; only its Argon2id hash is stored in PostgreSQL. All six accounts use the seed script's shared development password. The password is stored in the Git-ignored, mode-0600 `.env.development-accounts` file in this backend directory; open that file locally to obtain credentials. Do not copy it into reports, Git or frontend configuration.

| Role | Email | Runtime access verified |
| --- | --- | --- |
| Administrator | admin@example.invalid | Web profile and user administration allowed |
| Supervisor | supervisor@example.invalid | Web profile allowed; user administration denied |
| Office Staff | office_staff@example.invalid | Web profile allowed; user administration denied |
| Warehouse Staff | warehouse_staff@example.invalid | Android login allowed; web login denied |
| Seller A | seller_a@example.invalid | Web profile allowed; user administration denied; separate owner |
| Seller B | seller_b@example.invalid | Web profile allowed; user administration denied; separate owner |

No fake products, receiving records or inventory transactions were added to the active development database. Verification confirmed six users, two owners, zero products, zero receipts and zero movements. Runtime login/logout checks legitimately added authentication and audit records.

## Runtime results

PostgreSQL and FastAPI were already running. Express was started from the latest backend directory on 5050; Vite was started on 5173. `GET /api/health`, `/api/db-health` and `/api/ai-health` each returned 200. Frontend HTTP returned 200.

For each seeded account, real HTTP login, profile lookup, refresh, permission enforcement, authenticated Socket.IO, logout and post-logout rejection passed. Warehouse Staff used the Android header and was separately rejected by the web channel. All six password hashes were verified without printing hashes or credentials. Seller owner IDs differ. Anonymous user-management requests return 401; unauthorized roles return 403. CORS/CSRF behavior is covered by the backend HTTP integration suite.

Actual browser automation was attempted but no browser surfaces are available in this session. Visual dashboard checks were not performed. Protected frontend routes and role navigation were verified by the existing frontend tests; this does not replace browser UAT.

## Automated verification

| Check | Result |
| --- | --- |
| Backend TypeScript build and core tests | 7 passed |
| PostgreSQL authentication integration | 26 passed |
| Receiving/inventory integration | 13 passed |
| Main-foundation migration/transfer integration | 3 passed |
| Frontend lint, TypeScript and production build | Passed |
| Frontend regular suite | 144 passed; 4 optional live tests initially skipped |
| Frontend live infrastructure suite against running application | All 4 subsequently passed |
| Production frontend credential exclusion check | Passed |
| Prisma validation, generation, migration status and drift | Passed; zero drift |
| Docker Compose configuration | Passed |

Total: **49 backend checks and 148 frontend checks passed** across the ordinary and live runs. The integration tests enforce isolated port 55438 and never target development port 5433. Their fixtures verify user creation/search/edit, role assignment, activation/deactivation, enrollment/reset delivery behavior, seller isolation, password change, logout-all, session revocation, approvals, quantity inspection, putaway, transfers, adjustments, lots/expiry, idempotency and concurrency. These mutation tests ran only in the isolated test environment. No test guards or assertions were weakened. The old `tests/database-check.mjs` is a historical Stage 1–2 three-migration probe, not the current integrated-schema suite; it was not run against the new development schema. There is no backend lint script configured; TypeScript and automated tests provide its configured checks.

The first sandboxed core-test attempt could not bind localhost (`EPERM`); rerunning with local-network permission passed. Prisma initially required fresh post-block reset consent; the reset proceeded only after the user's explicit confirmation. Generation introduced comment whitespace only; automated normalization restored the committed formatting with no model/client code changes.

## Feature status and remaining issues

Working within existing scope: PostgreSQL authentication, authorization, account administration, seller ownership enforcement, account security, sessions and Socket.IO authorization. Receiving/inventory internal services pass their integration suite, including transactional protections.

Partial: receiving/inventory are internal backend services, with no completed REST/UI workflow. Stage 4–5 database models exist but do not imply implemented order/picking/packing/shipping services. Preview operational screens are not production-connected warehouse features. The FastAPI health endpoint works; business AI integration is unfinished. The native Android PDA application remains a separate future application.

Follow-up issues to create after approval:

1. Configure trusted production email delivery for enrollment/reset; currently unconfigured delivery is reported honestly and does not claim successful email delivery.
2. Implement receiving/inventory HTTP/UI integration, then Stage 4–5 business services in dedicated work.
3. Resolve previously documented frontend dependency advisories without unrelated upgrades in this task.
4. Address the `pg` concurrent-query deprecation warning before upgrading to pg 9.
5. Perform manual browser UAT for role dashboards and account flows.
6. Continue the separate mapping decision for any teammate database with populated warehouse records. This local reset does not resolve that deployment blocker. Preserve the approved stateful authentication contract when reconciling older architecture proposals.

No GitHub issues were created, no code was pushed or merged, and no commit was made during this runtime setup.

## Start the application next time

Use this Compose project name explicitly to reuse the original containers and volume; do not run Compose under the worktree's default project name.

Terminal 1 — existing PostgreSQL and FastAPI services:

```sh
cd ~/Desktop/SiamHub-WMS/SP2-WHM-Backend
docker compose -p sp2-whm-backend up -d db ai
```

Terminal 2 — integrated backend:

```sh
cd ~/Desktop/SiamHub-WMS/SP2-WHM-Backend
npm run dev
```

Terminal 3 — frontend:

```sh
cd ~/Desktop/SiamHub-WMS/SP2-WHM-Frontend
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open `http://localhost:5173`. Do not start the original backend simultaneously on 5050. Existing private environment files are already configured. Reset and seed commands are not part of normal startup; do not rerun them to start the application.

Optional verification:

```sh
curl --fail http://localhost:5050/api/health
curl --fail http://localhost:5050/api/db-health
curl --fail http://localhost:5050/api/ai-health
```

Tracked changes requiring a future commit are this report and the backend/frontend progress-report updates. Runtime configuration and credentials remain ignored. The frontend remains on `feature/authentication-authorization` at `08a9b43`; the tested tree matches the previously fetched frontend main merge. No frontend design or theme changes were made.

## Backend directory consolidation — 6 December 2026

The official backend is now `~/Desktop/SiamHub-WMS/SP2-WHM-Backend`, on main at `b880ce1`, synchronized with fetched origin/main. The redundant linked worktree was removed with `git worktree remove --force` only after verifying its changed reports and ignored private files were preserved. The force option was required for those already-preserved uncommitted/ignored files; it did not rewrite Git history. All recovery/feature branches remain, including committed reconciliation candidate `c8e0a4f` and `backup/auth-before-schema-reconciliation`.

The official node_modules is the original real directory, not a symlink. The integration worktree's symlink was removed with that worktree. Both `.env` configurations had identical values; the latest private `.env` and `.env.development-accounts` were copied byte-for-byte and retained with mode 0600. Runtime reports were preserved and current startup paths updated. Historical references in the reconciliation report are explicitly labeled historical.

No development database reset, migration application, data transfer or record deletion occurred during consolidation. The existing Docker project `sp2-whm-backend`, database container, PostgreSQL 5433 mapping, volume and FastAPI 8000 service were preserved. The development database still has 7 applied migrations, 36 application tables, 6 users and 2 owners, with zero Prisma drift. Login/logout verification creates ordinary session/audit events only. Unrelated projects were untouched.

The backend was restarted from the official directory on 5050; frontend connectivity remains on 5173. All three health endpoints returned 200. All six existing accounts passed live login/profile/logout verification, Warehouse Staff retained Android-only access, and all four live frontend infrastructure tests passed. Backend build, 7 core checks, 26 authentication checks, 13 inventory checks, 3 foundation checks, Compose validation and migration status/drift checks passed.

An initial combined database-suite run exposed a numeric-search fixture collision (the search also matches email/name substrings in the retained test database). The supported separate suite commands passed on rerun. No assertion or application behavior was changed; improving fixture isolation remains test-maintenance work. Existing pg concurrency deprecation warnings remain. The isolated test container was stopped afterward, leaving one active SiamHub development PostgreSQL instance. Retained stopped test containers were not deleted.

Git changes from this operation are documentation only. Backend: BACKEND_PROGRESS.md, SCHEMA_RECONCILIATION_REPORT.md and this LOCAL_RUNTIME_VERIFICATION.md. Frontend: docs/FRONTEND_PROGRESS.md. Runtime secrets remain ignored; no commit, push or merge was made. Use the startup commands above from the official backend directory, keeping `-p sp2-whm-backend` explicit.
