# Post-merge consolidation

## Initial audit and plan

Clean main tips were backend 1a6617d (PR 57, after PR 56 at 819ea1f) and frontend f479e16 (PR 18). The backend merge changed 97 files and added seven migrations. Review branches are refactor/backend-consolidation and refactor/frontend-consolidation.

Initial findings before code changes

- Fresh deployment of 15 migrations succeeded. An isolated copy of the populated eight-migration test database failed migration 10 on its approval check. BIN values would also block migration 11. Development had 388 application rows, 30 sessions and no locations or approvals. No permission to migrate development or rewrite migration history.
- PR 57 required owner assignments for staff login, ignored legacy seller links, introduced a second bearer parser and separate inventory expiry rules. The two receiving paths share tables but disagree about partial counts. New integration tests can default to the development URL and attempt to delete audit events.
- ConnectedPage chooses backend account, settings and administration views while other routes display placeholders. Preview screens are separate workflows. The same API path must never fall back to fixture data.

Plan agreed before structural edits

1. Keep the 15 migrations and isolate rehearsal databases. Add the approved forward-only compatibility migration for fresh installs and supported upgrades.
2. Reuse authentication and Stage 3 accounting. Preserve inbound requests and notifications. Protect historical approvals and audit data. Guard test connections.
3. Connect read-only inventory with existing authenticated HTTP and EN/TH controls. Retain preview and distinguish unfinished modules.
4. Inventory routes, run isolated regressions and record blockers before team review.

## Consolidation results

| Area | Before | Review branches |
|---|---|---|
| Auth, RBAC and users | Parallel bearer parsing, token helpers and profile projections, mandatory owner membership for staff | auth/service and auth/security are authoritative. Middleware delegates to shared bearer and session checks. The view adapter uses safeUser. Explicit memberships take precedence, even if inactive. Only accounts without memberships use the active legacy owner. Staff can authenticate without a seller. Mixed seller and staff access remains restricted. |
| Sessions | Conflicting cookie expectations and cumulative email login counter | Strict cookie policy, verified logins clear the email window. IP limits remain independent. Confirm deployment uses same-site cookies. |
| Master data, barcode, zones and locations | Free-form location input conflicted with database enum | master-data remains authoritative, validates supported types. No alternate barcode registry. |
| Inbound and receiving | Duplicated ownership checks and an inspection overwrite path | receiving-master validates owner, active products and warehouse. Linked receipts require matching approved inbound requests. PR 57 inspection shares the Stage 3 transaction lock, protects assigned and final records and cannot rewrite expected quantity. Stage 3 retains assigned inspection, discrepancy review and putaway. |
| Inventory, expiry and outbound | Different expiry boundaries and non-storage eligibility | Stage 3 owns stock movements, putaway, transfers and Bangkok date policy. Inventory availability, order allocation and fulfillment exclude non-storage stock. Existing lots, reservations, picking and parcel contracts remain. |
| Adjustments and audit | Mandatory inbound targets prevented adjustment creation | adjustments/service owns review and stock effects. Typed discrepancy linkage and migration 16 support both workflows. Preserve append-only history including operational parcel and allocation data. |
| Notifications | PR 57 user inbox | Kept distinct from audit events and frontend messages. Existing authenticated routes retained. |
| Tests | Split suites, unsafe fallback and repeated setup | tests/isolated-database.mjs guards fixture imports. test:foundation-api runs the merged tests. Existing module scripts remain. No audit deletion for fixture cleanup. |
| Web | Four redundant list/detail route pairs and preview component imports in production | Four optional-ID routes, one real inventory screen, shared bilingual pagination, development-only fixture loading and preview element gates. Main JS in the measured build fell from 544.26 to 415.34 kB. Preview import spreadsheet code is excluded. |

No exact duplicate Express method/path pair among 135 mounted operations. No endpoint was removed. Tighter validation can reject formerly accepted inputs. Existing response formats remain in place, including differences between the two receiving paths. Keep the service middleware adapters until a versioned error contract is agreed.

No source folders, lockfiles, reports, generated clients or packages were deleted. Duplicate logic was removed in place. No tracked duplicate generated Prisma files identified. Ignored dependency copies and local configuration were left alone. A clean dependency installation should be performed separately if local tool duplicates recur. Keep legacy auth helpers pending confirmation of offline consumers. Preview components, CSS, test fixtures, separate role dashboards and historical guides still have distinct purposes. No package upgrades or permission grants.

## Open decisions

1. Block automated migration of populated warehouses. See DATABASE_RECONCILIATION_REPORT.md. Review migration 16 before any deployment.
2. Agree on a single operational handoff from inbound inspection to assigned putaway, including overage disposition. The routes share data, but finalizing an inbound inspection does not itself create a Stage 3 putaway task. Do not submit the same operation to both.
3. Align error envelopes, document historical owner-link retirement and test concurrent permission revocation across both receiving adapters. Review the deployment cookie topology and owner assignments before rollout.
4. Follow FRONTEND_INTEGRATION_MATRIX.md in the frontend repository for unfinished workflows. Production inventory is read-only. No Android or shipping execution changes.
5. Use API_INVENTORY.md and REGRESSION_TEST_REPORT.md as the review index. Retain prior implementation reports as point-in-time records.
