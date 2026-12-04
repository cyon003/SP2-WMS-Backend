# Authentication foundation

Implemented locally on `feature/authentication-authorization`. Nothing has been pushed. Existing warehouse calculations and transaction rules remain in Stage 3; warehouse HTTP APIs are still pending. See [authorization](AUTHORIZATION.md), [API contract](API_AUTH.md) and [permission matrix](PERMISSION_MATRIX.md).

## Architecture

PostgreSQL is authoritative for identity, status, roles, grants and seller ownership. Passwords use independently salted Argon2id (19 MiB, two iterations, parallelism one), following the [OWASP password guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). Passwords are 12–128 characters by default, never trimmed or truncated. Unknown accounts still perform password verification. Authentication responses omit password and PIN hashes. Emails are trimmed and lowercased, with database uniqueness on their normalized form.

Access and refresh credentials are opaque 256-bit random values. Only SHA-256 digests are stored. There are no JWT signing keys, issuer/audience claims or client-authoritative roles. Each authenticated operation resolves the session and current database grants. Access expires in 15 minutes. Refresh rotates both credentials; used refresh credentials remain recorded so reuse revokes the entire session family, including concurrent stale requests. Default absolute lifetime is seven days and idle lifetime one day; remember-me changes these to 30 and seven days. Refresh renews idle expiry, never absolute expiry. Logout revokes one session; logout-all and password changes/reset revoke all sessions. Account profile, roles, status and owner changes revoke affected sessions. Role-grant changes take effect on the next authorization check.

Web access credentials stay in memory. The refresh cookie is HttpOnly, SameSite=Strict, scoped to `/api/auth`, with absolute expiry. Production requires HTTPS, Secure cookies and the `__Secure-` cookie prefix. Deploy web and API on the same site; unrelated sites will not receive Strict cookies. Authentication mutations require an explicitly allowed Origin and `X-SiamHub-Client: web`. CORS is an exact origin allowlist, never wildcard. Bearer-authenticated administration does not accept a cookie as authentication. JSON bodies are limited to 16 KiB. Database rate limits cover IP and normalized account identifiers; logs contain no passwords or credentials.

The frontend serializes refresh within a tab and uses Web Locks across tabs where available. Unsupported browsers or simultaneous devices sharing a refresh credential can trigger strict reuse detection and require sign-in again. GET retries once after an expired access credential; mutations are not automatically replayed. Failed backend authentication never falls back to preview accounts.

## Local setup

Use Node/npm versions compatible with the existing lockfile. Run `npm ci`, `npx prisma generate`, then `npm run build`. Configure DATABASE_URL for a dedicated database and FRONTEND_URL for the browser origin. Run `npx prisma migrate deploy` **only after the migration checks below**. Start with `npm run dev`; the default API port is 5050. The frontend uses `VITE_API_URL=http://localhost:5050` and `VITE_AUTH_MODE=backend`.

To seed a disposable development database, supply NODE_ENV=development, AUTH_SEED_DEVELOPMENT=true and a strong AUTH_SEED_PASSWORD through your local process environment, then run `npm run seed:auth`. Default addresses are admin, supervisor, office_staff, warehouse_staff, seller_a and seller_b at example.invalid. AUTH_SEED_EMAIL_DOMAIN can override that domain. Existing passwords/accounts are never overwritten. Two distinct seller owners are created. Warehouse accounts authenticate through the Android contract only. No credentials are embedded in source or the frontend bundle.

For a new non-development database, use `npm run bootstrap:admin` with AUTH_BOOTSTRAP_EMAIL and AUTH_BOOTSTRAP_PASSWORD supplied securely. Bootstrap refuses an existing active canonical ADMIN or an existing email. Review existing role aliases first; seeding does not rewrite existing role grants, even empty ones. Remove temporary bootstrap/seed variables after use. Do not put real passwords in shell history, documentation or Git.

## Enrollment and reset delivery

Admin-created accounts have no password and status ENROLLMENT_REQUIRED. Request enrollment/reset through the user administration API. Reset credentials are hashed, single-use and expire after 30 minutes. Completion activates eligible enrollment accounts and revokes previous sessions and reset credentials. Forgot-password always returns the same response regardless of account existence.

Delivery is injected into AuthService. **Production email delivery is not implemented: enrollment and forgotten-password recovery are deployment blockers until a trusted delivery provider is configured.** Without delivery, requests remain generic and no usable token is issued. For explicit local testing only, NODE_ENV=development plus AUTH_DEV_RESET_DIR pointing to an absolute private directory enables files with directory mode 0700/file mode 0600. These contain sensitive reset credentials: never serve, commit or share the directory. Open the frontend `/reset-password` and paste the credential, or use a `#token=...` fragment. Production refuses this setting.

## Database and migration safety

The auth migration adds session, refresh-history, password-reset and rate-limit tables; nullable password enrollment; user owner association and legacy mapping metadata; owner active status; nullable audit actor for anonymous failures; normalized-email constraints; and an audit UPDATE/DELETE rejection trigger. Schema-generated Prisma files are committed with the migration. Historical migrations have not been rewritten.

Fresh disposable PostgreSQL migration deployment has been tested. **Do not apply the historical Stage 1 migration to a populated legacy `User` table.** It requires fields legacy rows lack. A populated legacy-schema test confirms failure and rollback preserve original rows. This remains a production cutover blocker, not an instruction to reset or baseline a populated database.

Before any deployment: back up and verify restore; inventory migration history, row counts, external foreign keys, role aliases, emails colliding under lower(trim(email)), and existing password formats. Resolve collisions explicitly. Rehearse on a restored copy. Prisma migrations are not implicitly atomic: if deployment fails, inspect actual schema and migration state and restore/reconcile from the verified backup under a reviewed recovery plan; do not blindly mark a partial migration applied or rerun destructive SQL.

For original legacy accounts only, the side-by-side transfer tool reads the source in a read-only transaction:

- Set LEGACY_DATABASE_URL and run `node scripts/legacy-user-transfer.mjs export /private/path/accounts.json`. It refuses incoming foreign keys to the legacy User table and writes a new private file only.
- Create a separate empty target, apply all migrations, seed/review its role catalog, and build the backend.
- Set DATABASE_URL to that target, AUTH_CONFIRM_NEW_TARGET=true and LEGACY_ROLE_MAP to an explicitly reviewed JSON mapping of each source role to a canonical target role. Run `node scripts/legacy-user-transfer.mjs import /private/path/accounts.json`.
- Review preserved UUID, timestamps, role and email mappings, counts, owner associations and enrollment. Repeat import is idempotent by legacy ID. Source rows are never deleted/updated. Unknown roles, malformed rows and normalized-email collisions fail the transaction. Seller enrollment needs a verified active owner association.
- Cutover, business-record transfer and external-reference mapping require a separate reviewed plan. The tool transfers accounts only; it does not migrate arbitrary legacy warehouse data or rewrite migration history.

## Verification and operational limitations

Automated suites cover password bounds/hashes, generic failures, web/mobile policy, expired/tampered/revoked credentials, refresh reuse/concurrency, resets, rate limiting, current grants, last-admin protection, owner isolation, Stage 3 gateway checks, append-only audit, HTTP cookies/CSRF/validation and authenticated sockets. Tests use a disposable PostgreSQL database, never the configured application database. Run `npm test`; run `STAGE3_DATABASE_URL=postgresql://stage3@127.0.0.1:55438/siamhub_stage3 npm run test:auth` and `npm run test:stage3` with that same explicit environment for the integration suites.

MFA is not implemented; accounts marked twoFactorEnabled fail closed. PIN login is not implemented. Configure TLS, a least-privilege runtime database role, backup/retention and monitoring before deployment. Audit triggers do not protect against database superusers or TRUNCATE: deny those privileges to the application role. Expired session/history/rate-limit retention needs an operations policy; never prune live refresh history. Express does not trust arbitrary proxy headers; configure a reviewed proxy topology before using forwarded client IPs. Global security transaction locking favors correctness over high-volume throughput. There is no production email provider or live warehouse controller integration yet.

Dependency overrides pin compatible patched effect 3.x under Prisma configuration and ws 8.x across the socket dependency tree; keep them under review when upstream packages update. Do not use an automatic major downgrade to silence an audit.

## Compose credentials

Set `POSTGRES_PASSWORD` in the ignored local `.env` to match the existing development database password and `DATABASE_URL`. Compose no longer contains a hardcoded password. Changing this variable does not rotate credentials in an already initialized volume. The former local default remains in pre-existing Git history; this configuration change does not rewrite history or alter database records.
