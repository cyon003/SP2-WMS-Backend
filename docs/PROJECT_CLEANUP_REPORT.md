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
