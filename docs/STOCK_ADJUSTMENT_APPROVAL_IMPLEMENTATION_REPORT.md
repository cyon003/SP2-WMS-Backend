# Issue 46 implementation review

Local branch `46-stock-adjustment-approval-Cyon` at `861d036`, 28 December 2026. See the [API and Postman guide](STOCK_ADJUSTMENT_APPROVAL_API.md) for all seven routes, examples, permissions, error handling and deployment steps.

## Audit

The tree started clean. No AGENTS.md was present in the workspace. The existing Stage 3 code already handled signed stock changes, immutable ledger entries, expiry checks, location capacity including pending putaway, reservations and command replay. It lacked an adjustment-specific approval API. The local remote-tracking ref origin/feat/wms-backend-foundation contains inventory availability and receiving discrepancy approval code with different schema and expiry assumptions. No adjustment implementation was found there. It was inspected without checkout or merge.

InventoryRequest is the replay store. ApprovalRequest has a typed reference and lifecycle fields but lacks adjustment line columns. InventoryBalance uniquely identifies product, location and nullable lot. InventoryLot has no separate quantity counter. ApprovalRequest.requestType is STOCK_ADJUSTMENT and referenceId identifies an existing balance. The current reason is searchable on the approval. Requested and edited snapshots use the existing append-only audit_logs table, indexed by table and record. The latest revision is the audit ID. The decision audit contains the review reason, revision, and movement ID on approval. Existing approvedById and approvedAt represent the reviewer and time on both approval and rejection, consistent with receiving. Cancellation attribution is in history.

## Safety review

- Bearer authentication and live transaction permission checks precede writes and replay. Existing session-backed callers cannot use the direct adjust method. The pre-existing trusted internal Stage3Service without an authorization adapter still supports direct corrections for legacy callers. Keep it out of HTTP and production background jobs.
- Both adjustment roles can request and independently review. Approval also needs inventory.adjust. No seller or assigned-task role receives access. A seller can see only its own inventory movements under existing permissions. Adjustment movements use generic public text. Request remarks and reviewer notes remain internal.
- An advisory transaction lock shared with allocation, transfer, putaway and master data serializes writers. One pending request per balance is enforced under that lock. The revision prevents approval after a concurrent edit. The pending-state update and history checks protect terminal decisions. Physical count and identity changes require an explicit refresh by editing or cancelling. A reservation change alone requires a fresh availability check.
- Only approval changes stock. The signed balance change, one movement referencing the approval, stock audit, decision audit, status and replay result commit together. Deferred ledger constraints independently check the physical count. No lot updates, allocation releases, changes to FEFO or outbound writes occur.
- No schema migration was required. Typed foreign keys from approvals to balances, a database-enforced pending uniqueness constraint and separately indexed adjustment line fields would require an approved future migration. Retain audit events permanently. Do not allow another writer to bypass the shared lock. Lists page approvals in PostgreSQL and load revision history for the page in one additional query. Very long revision histories may need a dedicated read model later.
- Existing balances only. A first-ever positive balance for an unrecorded bin/lot requires a separate approved workflow. No automatic disposal, bulk correction, per-warehouse membership grants or financial valuation. Confirm reviewer and requester policy before granting access. No development account grants were applied.

## Files

- src/adjustments/http.ts, service.ts and validation.ts implement the workflow.
- src/app.ts, src/auth/catalog.ts and src/auth/stage3.ts mount routes, define grants and verify actors.
- src/stage3/service.ts shares validation and movement logic between legacy internal corrections and approved requests.
- scripts/grant-orders.mjs extends the existing additive permission synchronizer with --adjustments. The preview is the default. Existing user roles are preserved.
- package.json, tests/adjustments.test.mjs and tests/adjustments.integration.mjs register and exercise the workflow.
- docs/STOCK_ADJUSTMENT_APPROVAL_API.md, this report and docs/BACKEND_PROGRESS.md document integration and review status.

## Verification procedure

Run npm run build, npx --no-install tsc --noEmit, npx --no-install prisma validate, npx --no-install prisma migrate status and npx --no-install prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code. For database suites set STAGE3_DATABASE_URL to the isolated PostgreSQL fixture URL guarded in tests/warehouse-fixture.mjs on port 55438 and FOUNDATION_DATABASE_URL to the same isolated URL. Never use development for write tests. Run each npm script sequentially. The adjustment integration suite checks preview and repeated grants on the isolated fixture only.

The original 117 checks passed before changes. A sandbox-only attempt could not open localhost listeners for six HTTP tests. A subsequent regression run detected a synchronous throw in the new direct-adjust guard. Restoring the async contract preserved the existing rejection behavior without weakening authorization.

## Final results

| npm run script | Passed |
|---|---:|
| test | 11 |
| test:auth | 26 |
| test:master-data | 18 |
| test:stage3 | 13 |
| test:receiving | 17 |
| test:foundation | 4 |
| test:inventory | 8 |
| test:orders | 8 |
| test:expiry | 6 |
| test:fulfillment | 8 |
| test:adjustments | 10 |
| Total | 129 |

All 117 existing checks and 12 new checks passed in the final sequential run. Two unit tests cover validation. Ten real PostgreSQL and HTTP tests cover pending and edited requests, stale revisions, grants, lot preservation, rejection, cancellation, self-review denial, permissions, inactive hierarchy, overdraw, reservations, duplicate writes, competing reviews, allocation and transfer races, seller privacy and rollback after a forced final-audit failure. Permission preview and repeat application assertions run during suite setup.

TypeScript, production build, Prisma validation, migration status, drift and Git whitespace checks passed. Eight migrations remain unchanged. The read-only repeatable-read fingerprint comparison matched sorted SHA-256 hashes of full JSONB rows for 357 application records across 36 tables and eight migration entries. No client generation or duplicate generated files. No lint script is configured.

Ready for merge review under the documented existing-balance and role scope. Permission activation is separate and requires authorization. All changes remain local and uncommitted.
