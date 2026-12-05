> Historical reconciliation report. On 6 December 2026 the temporary integration worktree was consolidated into `SP2-WHM-Backend` on main. Use that directory for all current commands. The old worktree name below describes historical work only.

# Main-foundation integration — 5 December 2026

This candidate is on `integration/main-foundation`, based on remote main `f4260a64e71acde4de2bd3df8a38576c0f0605d3`, in the separate `SP2-WHM-Backend-main-integration` worktree. The original `integration/schema-reconciliation` worktree, its uncommitted 36-model candidate, recovery branch, and published feature history are preserved. Nothing has been pushed or merged.

## Database foundation

The six main migrations are preserved unchanged. The active history contains those six migrations followed by `20261205010000_authentication_inventory_extensions`. The old feature Stage 3 and authentication migrations are excluded from active deployment; copies exist only under `tests/fixtures/feature-migrations` to reproduce the old database history.

The final schema has 36 models: main's 31 models plus InventoryRequest, AuthSession, RefreshCredential, PasswordReset and AuthRateLimit. Main's 11 order, picking, packing and shipping models remain. Their presence does not implement Stage 4–5 business services or HTTP endpoints.

Receiving uses main's `goods_receipt_id` primary key and Prisma `grnId`, `grnItemId`, `goodsReceipt`, `goodsReceiptItem` and inventory relation names. The service still accepts the established `receiptItemId` input. Authentication/account HTTP contracts are retained; no frontend changes were needed.

## Preserved behavior

The imported application retains password hashing, web/Android channel restrictions, sessions, refresh rotation, password enrollment/reset, rate limiting, administrator protections, RBAC, seller ownership checks, audit logging and Socket.IO authorization. Receiving retains inspection, discrepancy approvals, putaway, lot/expiry handling, ledger consistency, transfers, adjustments, idempotency and concurrent transaction protections.

The extension adds required receiving metadata, inspection quantities, owner association, authentication tables, command tracking and SQL protections. It changes receipt deletion from cascading to restrictive, strengthens lot/product and balance uniqueness, makes password hashes/audit actors nullable where required, and requires putaway assignment. These are deliberate compatibility differences, not a claim that all populated main databases can upgrade automatically.

## Verification

- Fresh PostgreSQL 17 installation: all seven migrations apply without duplicate-table errors.
- Existing main history with account/role/owner records: extension applies and existing values are preserved.
- Existing main receiving/inventory plus Stage 4–5 fixture records: extension refuses; all application records and tables remain unchanged.
- Existing feature five-migration history: side-by-side transfer preserves IDs, relationships, receipt mapping, ledger values and JSON audit arrays; dry-run writes nothing; nonempty destination and identical source/destination are refused.
- Prisma schema diff against the integrated database: no differences.
- Original regression suite: 7 core, 26 authentication and 13 receiving/inventory checks passed on the integrated schema.
- Prisma format, validation, generation and TypeScript build passed. Generated client code is generated rather than manually merged.

Reproducible additional tests: build, then run `FOUNDATION_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 node --test tests/main-foundation.integration.mjs`. These tests create uniquely named databases only on the isolated localhost port and retain them for inspection. PostgreSQL privileges to create databases are required.

## Remaining blockers and Git strategy

Main databases with receiving, balances, movements or putaway records need teammate-approved warehouse/creator/inspection/lot mapping. The migration deliberately refuses those records instead of assigning invented values. Nonnormalized account emails also require explicit review. No existing database has been migrated or transferred as part of this work.

Prisma currently masks the migration guard's original error with a transaction-aborted message. The regression test separately executes the SQL to confirm `MAIN_OPERATIONAL_DATA_REQUIRES_MAPPING`, rolls back, and verifies all application records remain unchanged. Investigate this diagnostic before operator rollout; do not remove atomicity to improve the message.

Do not apply this history directly over the old feature database. Follow DATABASE_TRANSITION.md. Review the stricter constraints with the teammate before deployment. Stage 3 HTTP endpoints and Stage 4–5 operational services remain separate delivery work. Existing frontend dependency vulnerabilities remain a known issue; no unrelated dependency upgrades were made.

Recommend a new reviewed commit and replacement PR from `integration/main-foundation` after mapping decisions and final team review. Keep PR #5 open until the replacement is verified. Do not rewrite the published feature branch, force-push, merge into main, or deploy this candidate without approval.

## Local commit review verification

Reviewed on 5 December 2026. A fresh fetch confirms backend `origin/main` remains `f4260a64e71acde4de2bd3df8a38576c0f0605d3`, the candidate's base. All six historical migration files match it byte-for-byte. All `src/auth` files and all original tests match published feature commit `d4b9e17`; the only receiving source adaptation is `src/stage3/service.ts` for main's field/relation names. Existing dependency pins, AI runtime cleanup and configuration hardening are carried forward from that published feature, not new unrelated upgrades.

Verification rerun: **49/49 backend checks pass** (7 core, 26 authentication, 13 inventory, 3 migration/transfer). The transfer test verifies password hashes and live PostgreSQL login after copying, plus source preservation. Fresh targets are deployed from all seven migrations during the transfer test. Prisma validation, TypeScript build, Compose validation and zero schema drift pass. The existing `pg` concurrent-query deprecation warning remains; it does not fail tests. Prisma-generated comments contain trailing whitespace; generated files were not manually merged.

Latest frontend remote main is `ca0e704`, whose tree is identical to tested frontend `08a9b43`. Frontend lint, TypeScript/production build and production credential exclusion check pass; **144 tests pass, 4 optional live infrastructure tests are skipped** because no live AI/infrastructure test configuration was supplied. Authentication adapter and account-management contracts are unchanged, and the backend HTTP/security integration checks pass. This is contract and automated-suite verification, not a new browser end-to-end acceptance test.

Candidate file review found no actual credentials, private keys, environment files, database dumps, dependency folders or build outputs selected for commit. `.env.example` contains placeholders only. Password literals in tests belong exclusively to synthetic isolated fixtures, not development login accounts. The old SQL files under test fixtures are necessary to verify the supported source history. No frontend files were modified.

### Team decisions before deployment

Confirm which teammate databases contain warehouse records and agree evidence-based warehouse/creator assignments, inspection quantity breakdown, lot attribution and an opening-ledger strategy. Confirm receipt reference uniqueness, required putaway assignee, restrictive receipt deletion and composite lot ownership constraints. Review existing normalized email, lot uniqueness and other data against new constraints; an empty operational dataset alone does not guarantee arbitrary master data passes every constraint. Existing seller identities on main also need confirmed owner associations; this migration never guesses them. Direct upgrades of the initial legacy UUID schema remain outside this candidate's supported path.

The existing architecture proposal describes stateless JWTs and `/api/v1`; this implementation deliberately preserves the working stateful opaque-session `/api` contract. Team alignment on that proposal is required before adopting further API changes; no security behavior was weakened to match it.

**Ready for a draft replacement PR and team review; not approved for populated warehouse database deployment or automatic merge.** The original PR #5 remains open. A replacement PR should clearly carry the blocker and link to this report and transition runbook.
