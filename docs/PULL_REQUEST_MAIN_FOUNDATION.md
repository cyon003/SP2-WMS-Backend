# Proposed title

Integrate authentication and inventory services on main's Stage 1–5 schema

# Proposed description

The previous feature history and main both create Stage 3 tables, so combining their migrations fails. This replacement candidate starts from main's unchanged six migrations and adds one guarded authentication/inventory extension. It retains the working authentication, authorization, user administration, seller isolation and receiving/inventory services while adapting Prisma field names to main.

The candidate has 36 models. Old feature migrations are retained only as test fixtures. A read-only-source transfer tool supports moving the old development schema into a separately migrated empty database while preserving IDs, account hashes, ownership, ledger and audit records. The existing development database is untouched.

Validation: 49 backend checks pass; Prisma validation, TypeScript build, fresh installs, supported transition and no schema drift pass. Latest frontend main has the same tree as the tested frontend: lint/build and 144 tests pass; 4 optional live infrastructure tests were skipped. Six original migrations are byte-identical to main. Candidate credential/artifact review passed.

**Draft review only:** populated main receiving/stock databases intentionally refuse the extension until the team approves warehouse, creator, inspection and lot/ledger mappings. Existing master data must also satisfy the stricter constraints. See [reconciliation report](SCHEMA_RECONCILIATION_REPORT.md) and [transition runbook](DATABASE_TRANSITION.md). Production reset-email delivery and existing frontend dependency advisories remain known limitations. Stage 4–5 models do not imply completed operational APIs.

Intended replacement for #5. Keep #5 open until this replacement is reviewed and approved. Do not rewrite published history, force-push or deploy to existing databases as part of PR creation.
