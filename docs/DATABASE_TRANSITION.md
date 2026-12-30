# Development database transition runbook

The existing feature database remains authoritative until an explicitly approved cutover. Never replace its migration ledger with main's ledger or mark conflicting migrations as applied.

1. Review the new schema differences and confirm each environment's migration history with the teammate. Obtain a tested backup and agree a maintenance window. Keep backup files and credentials outside Git.
2. Provision a separate empty PostgreSQL database. Deploy the complete checked-in migration history (17 migrations with the catalog extension) there. Do not reuse an existing destination with records.
3. Stop application writers for the approved transfer window. The transfer reads a repeatable, read-only snapshot but cannot capture later source writes.
4. Set `SOURCE_DATABASE_URL` and `TARGET_DATABASE_URL` securely in the shell. Run `node scripts/transfer-feature-database.mjs` for preflight/dry-run. Do not put credentials into documentation or command history.
5. Review the counts and exact history compatibility. The tool accepts only the recorded five-migration feature history and a target matching the complete checked-in migration history. It requires permission to inspect PostgreSQL cluster identity, and caps this development-only transfer at 100,000 rows.
6. Only after approval, run the same command with `--apply`. It requires every target application table to be empty. It copies account hashes, roles, ownership, sessions, credential digests, inventory, ledger and audit records; maps receipt `grn_id` to `goods_receipt_id`; verifies row digests and deferred constraints; and advances sequences. The four new lifecycle columns receive `active=true`, matching the migration default; no previously stored lifecycle value is overwritten. The catalog extension gives legacy products `category_id=NULL`; category and image tables remain empty because this source lineage has no catalog metadata. Migration metadata is never copied. Source records are never changed. A failure rolls back inserted destination records (sequence counters may advance).
7. Verify login, role/channel restrictions, seller isolation, session policy, inventory totals, receipt relationships and sequence allocation against the destination. Decide whether to revoke transferred sessions as a separate explicit security operation. No credentials are printed by the tool.
8. Switch application connection configuration only after signoff. Retain the original database unchanged. If validation fails, leave the application on its original database. Do not allow writes to both databases.

For main-based databases already containing warehouse operational records, this transfer tool is not applicable. The extension intentionally refuses deployment until warehouse, creator, inspection quantities and lot attribution are mapped using confirmed facts. Prepare and rehearse a separate approved mapping rather than rewriting old migrations or silently changing stock history.

Transfer regression tests use isolated synthetic fixtures. Catalog verification also upgrades the separate local demo database; no production or legacy warehouse database was transferred or reset.
