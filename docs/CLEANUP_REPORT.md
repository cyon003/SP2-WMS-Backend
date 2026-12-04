# Backend cleanup — 1 December 2026

## Scope and audit

Started clean at `0cc5d9b`, including Stage 3 schema commit `ba37405`. Remote fetch succeeded with no newer teammate changes. Created `chore/backend-cleanup` from the Stage 3 feature branch. Reviewed INTEGRATION/STAGE3 reports, source/dependency inventory, scripts, schema/migrations/generated client, tests, Compose and the FastAPI image/entrypoint.

Backend has no visual theme; yellow design tokens and UI verification are documented in the sibling frontend's `docs/CLEANUP_REPORT.md`. No database redesign or business-rule change was performed.

## Cleanup

The FastAPI Docker entrypoint uses Uvicorn and the app imports FastAPI/Pydantic. The old requirements file pinned 59 packages including optional CLI/cloud tooling, exporters, templating, form/upload, email and alternate HTTP clients. Actual installed metadata from the prior image was inspected, including mandatory dependency markers under Python 3.12.

`ai-service/requirements.txt` now retains the **14-package pinned runtime dependency closure**: annotated-doc, annotated-types, anyio, click, fastapi, h11, idna, opentelemetry-api, pydantic, pydantic_core, starlette, typing-inspection, typing_extensions and uvicorn. All retained versions are unchanged. The required OpenTelemetry API is retained; unused exporters/SDK are removed. The rebuilt image installs exactly this closure and `pip check` passes.

Removed 45 pins: agent-detector, certifi, charset-normalizer, detect-installer, dnspython, email-validator, fastapi-cli, fastapi-cloud-cli, fastar, googleapis-common-protos, httpcore, httpcore2, httptools, httpx, httpx2, Jinja2, markdown-it-py, MarkupSafe, mdurl, opentelemetry-exporter-http-transport, opentelemetry-exporter-otlp-common, opentelemetry-exporter-otlp-proto-common, opentelemetry-exporter-otlp-proto-http, opentelemetry-proto, opentelemetry-sdk, opentelemetry-semantic-conventions, protobuf, pydantic-extra-types, pydantic-settings, Pygments, python-dotenv, python-multipart, PyYAML, requests, rich, rich-toolkit, rignore, sentry-sdk, shellingham, truststore, typer, urllib3, uvloop, watchfiles and websockets. No app code/config/tests use these extras. Node Socket.IO is independent and unchanged. Future Python upload, email or CLI functionality must explicitly add its own dependency rather than rely on an accidental frozen environment.

Removed genuinely empty local directories `src/config`, `src/middlewares`, `src/controllers`, `src/routes` using rmdir (which refuses nonempty directories). Git never tracked them. No source files were deleted, moved or renamed. The empty Python `__init__.py` is a valid package marker and was retained.

All npm runtime/dev dependencies remain: each supports source, generated Prisma client, ORM tooling, scripts, type checking or tests. Lockfiles and versions remain unchanged. No generated duplicates were found. Regeneration produced **no diff**. Internal Stage 3 service/validation code, all schemas and migration history are byte-for-byte unchanged from `0cc5d9b`. Historical Stage 1–2 database probes remain intentionally retained. Operational error/startup logs were not mistaken for debugging debris.

## Measured before and after

Source metrics count `.ts`, `.tsx`, `.css`, `.py` in `src` and `ai-service/app`, excluding generated Prisma source, node_modules, build outputs, caches and documentation. Source-containing folders count ancestors of these files; empty directories are reported separately. Byte sizes are exact. Image size is Docker's `.Size` for locally inspected images, not a network download claim.

| Measure | Before | After |
| --- | ---: | ---: |
| Source files | 8 | 8 |
| Source-containing folders | 6 | 6 |
| Empty source folders | 4 | 0 |
| Source lines | 1,828 | 1,828 |
| Source bytes | 55,241 | 55,241 |
| Compiled dist bytes (generated client/maps included) | 303,158 | 303,158 |
| npm runtime / dev dependencies | 9 / 7 | 9 / 7 |
| Python pinned runtime requirements | 59 | 14 |
| AI image bytes | 71,887,930 | 52,370,493 |
| HTTP/validation tests | 7 | 7 |
| PostgreSQL integration groups | 13 | 13 |

Image reduction: 19,517,437 bytes, approximately 27.2%. No unsupported source-code shrinkage claim: the meaningful backend reduction is dependency/image footprint, while intentional business code remains intact.

## Verification and data safety

Executed before and after cleanup:

- Backend TypeScript build and 7 default HTTP/validation tests: passed.
- All 4 existing migrations deployed successfully to a new PostgreSQL 17 tmpfs container on loopback port 55438.
- 13 real Stage 3 database integration groups: passed both runs, including partial receiving/putaway, authorization/seller isolation, expiry, ledger constraints, rollback, concurrent stock writes and duplicate protection.
- Prisma validation and generation: passed; no generated/schema/migration diffs.
- Additional TypeScript unused-local/unused-parameter checks: passed.
- Docker Compose configuration: passed.
- Clean AI image build and `pip check`: passed.
- Real AI `/health` and `/openapi.json`: 200; `/analyze` valid fixture preserves the existing `received` placeholder response; invalid input returns 422.
- Frontend's 4 opt-in live tests: passed against isolated Express 55051, PostgreSQL 55438, AI 58001; actual backend/database/AI response contracts and Socket.IO readiness verified. Full frontend final suite: 125 passed, including two new contrast checks.

No existing data was reset, no volumes deleted, no migration rewritten, no models/relationships changed, no auth bypass added. Tests used uniquely named fixtures in the disposable database. The isolated containers and backend process are stopped after checks. The existing pg adapter concurrent-query deprecation warning still appears during integration tests; no unrelated dependency upgrade was attempted.

Browser visual inspection was unavailable because computer-use tools returned an empty browser inventory and rejected Chrome/in-app browser creation. This limitation belongs to frontend visual QA; backend tests above were actually executed.

## Git and remaining blockers

Branch `chore/backend-cleanup`. Commit `9f97de5` contains the dependency cleanup; a subsequent documentation commit records this report. No push/main merge, branch deletion or history rewriting.

Existing blockers remain: legacy populated-user migration, missing authentication/ownership/master-data APIs, proposed Stage 3 schema/business-policy agreement and full authenticated integration. Internal Stage 3 code is intentionally unmounted. Frontend branding uses a documented temporary yellow pending original assets. No backend work was deleted merely because it awaits integration.

## Follow-up cleanup — 2 December 2026

Removed generated Python bytecode and its empty cache folder; ignore rules already prevent recurrence in Git. Enabled TypeScript unused-local and unused-parameter checks after confirming the existing source passes them. Kept generated Prisma source (required by the current client import/build setup), migration history, seed and transfer scripts, installed dependencies, local tool configuration and all tests. Development database accounts and service configuration are unchanged.

Found 32 orphaned compiled Prisma files (old duplicate filenames ending in ` 2`) in ignored `dist/`. Backend builds now clear only `dist/` before TypeScript compilation, preventing stale output from surviving source removal. Frontend lint/build and 132 tests passed (four opt-in live tests skipped); backend build and seven core tests passed.
