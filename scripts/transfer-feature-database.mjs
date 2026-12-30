/** Offline side-by-side transfer. Source is read-only; destination must be newly migrated and empty.
 * Never copies migration metadata, resets a database, overwrites a row, or normalizes account data.
 */
import pg from "pg";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, dirname } from "node:path";
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const tableOrder = [
  "Product_Owners",
  "Users",
  "Roles",
  "Permissions",
  "User_Roles",
  "Role_Permissions",
  "WAREHOUSES",
  "WAREHOUSE_ZONES",
  "STORAGE_LOCATIONS",
  "Online_Stores",
  "Products",
  "Product_Barcodes",
  "Inventory_Lots",
  "approval_requests",
  "Goods_Receipts",
  "Goods_Receipt_Items",
  "Putaway_Tasks",
  "Stock_Movements",
  "Inventory_Balances",
  "inventory_requests",
  "auth_sessions",
  "refresh_credentials",
  "password_resets",
  "auth_rate_limits",
  "audit_logs",
];
const quote = (s) => '"' + s.replaceAll('"', '""') + '"';
const canonical = (x) =>
  Array.isArray(x)
    ? "[" + x.map(canonical).join(",") + "]"
    : x && typeof x === "object"
      ? "{" +
        Object.keys(x)
          .sort()
          .map((k) => JSON.stringify(k) + ":" + canonical(x[k]))
          .join(",") +
        "}"
      : JSON.stringify(x);
const signature = (rows) =>
  createHash("sha256")
    .update(rows.map(canonical).sort().join("\n"))
    .digest("hex");
function requireThat(value, message) {
  if (!value) throw Error(message);
}
async function history(client, expected) {
  const { rows } = await client.query(
    'SELECT migration_name,checksum,finished_at,rolled_back_at FROM "_prisma_migrations" ORDER BY migration_name',
  );
  requireThat(
    rows.length === Object.keys(expected).length,
    "MIGRATION_HISTORY_MISMATCH",
  );
  for (const row of rows)
    requireThat(
      row.finished_at &&
        !row.rolled_back_at &&
        expected[row.migration_name] === row.checksum,
      "MIGRATION_HISTORY_MISMATCH",
    );
}
async function expectedTarget() {
  const result = {};
  for (const e of await readdir(join(root, "prisma/migrations"), {
    withFileTypes: true,
  })) {
    if (!e.isDirectory()) continue;
    const data = await readFile(
      join(root, "prisma/migrations", e.name, "migration.sql"),
    );
    result[e.name] = createHash("sha256").update(data).digest("hex");
  }
  return result;
}
async function tables(c) {
  return (
    await c.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations' ORDER BY tablename",
    )
  ).rows.map((r) => r.tablename);
}
async function snapshot(c, table) {
  return (
    await c.query(`SELECT row_to_json(t) AS row FROM ${quote(table)} t`)
  ).rows.map((r) => r.row);
}
const lifecycleTables = new Set(["Products", "WAREHOUSES", "WAREHOUSE_ZONES", "STORAGE_LOCATIONS"]);
const addedColumns = new Map([
  // Legacy products have no category information; preserve that absence in the additive catalog column.
  ["Products", { category_id: null }],
  ["Goods_Receipts", { inbound_request_id: null }],
  ["Goods_Receipt_Items", { inbound_request_item_id: null, over_received_quantity: 0, over_received_disposition: null }],
  ["approval_requests", { inbound_request_id: null, goods_receipt_item_id: null }],
]);
function mapped(table, row) {
  if (table === "STORAGE_LOCATIONS")
    requireThat(["STORAGE","STAGING","QUARANTINE"].includes(row.location_type), "LOCATION_MAPPING_REQUIRED");
  if (table === "approval_requests" && row.request_type !== "STOCK_ADJUSTMENT")
    throw new Error("APPROVAL_MAPPING_REQUIRED");
  row = { ...addedColumns.get(table), ...row };
  if (lifecycleTables.has(table)) return { ...row, active: true };
  if (table !== "Goods_Receipts") return row;
  const { grn_id, ...rest } = row;
  return { ...rest, goods_receipt_id: grn_id };
}
export async function transferFeatureDatabase(
  sourceURL,
  targetURL,
  { apply = false, maxRows = 100000 } = {},
) {
  requireThat(sourceURL && targetURL, "SOURCE_AND_TARGET_REQUIRED");
  requireThat(
    Number.isSafeInteger(maxRows) && maxRows > 0 && maxRows <= 100000,
    "INVALID_ROW_LIMIT",
  );
  const source = new pg.Client({ connectionString: sourceURL }),
    target = new pg.Client({ connectionString: targetURL });
  try {
    await source.connect();
    await target.connect();
    const identity = async (c) =>
      (
        await c.query(
          "SELECT current_database() AS database, system_identifier::text AS cluster FROM pg_control_system()",
        )
      ).rows[0];
    requireThat(
      canonical(await identity(source)) !== canonical(await identity(target)),
      "SOURCE_EQUALS_TARGET",
    );
    await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await target.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
    await source.query("SET LOCAL statement_timeout='60s'");
    await target.query("SET LOCAL lock_timeout='5s'");
    await target.query("SET LOCAL statement_timeout='60s'");
    await history(
      source,
      JSON.parse(
        await readFile(
          join(root, "scripts/feature-history-checksums.json"),
          "utf8",
        ),
      ),
    );
    await history(target, await expectedTarget());
    requireThat(
      canonical(await tables(source)) === canonical([...tableOrder].sort()),
      "SOURCE_TABLES_NOT_SUPPORTED",
    );
    const targetTables = await tables(target);
    await target.query(
      "LOCK TABLE " +
        targetTables.map(quote).join(",") +
        " IN ACCESS EXCLUSIVE MODE",
    );
    for (const table of targetTables)
      requireThat(
        (await target.query(`SELECT 1 FROM ${quote(table)} LIMIT 1`))
          .rowCount === 0,
        "TARGET_NOT_EMPTY",
      );
    let total = 0;
    const rowsByTable = new Map();
    for (const table of tableOrder) {
      const n = Number(
        (await source.query(`SELECT count(*) AS n FROM ${quote(table)}`))
          .rows[0].n,
      );
      total += n;
      requireThat(total <= maxRows, "DEVELOPMENT_TRANSFER_ROW_LIMIT");
      const rows = (await snapshot(source, table)).map((row) =>
        mapped(table, row),
      );
      const sourceColumns = (
        await source.query(
          "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1",
          [table],
        )
      ).rows
        .map((r) =>
          table === "Goods_Receipts" && r.column_name === "grn_id"
            ? "goods_receipt_id"
            : r.column_name,
        )
        .sort();
      if (lifecycleTables.has(table)) sourceColumns.push("active");
      sourceColumns.push(...Object.keys(addedColumns.get(table) ?? {}));
      sourceColumns.sort();
      const targetColumns = (
        await target.query(
          "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1",
          [table],
        )
      ).rows
        .map((r) => r.column_name)
        .sort();
      requireThat(
        canonical(sourceColumns) === canonical(targetColumns),
        "COLUMN_MAPPING_MISMATCH",
      );
      rowsByTable.set(table, rows);
    }
    if (apply) {
      for (const [table, rows] of rowsByTable) {
        const jsonColumns = new Set(
          (
            await target.query(
              "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND data_type IN ('json','jsonb')",
              [table],
            )
          ).rows.map((r) => r.column_name),
        );
        for (const row of rows) {
          const keys = Object.keys(row);
          await target.query(
            `INSERT INTO ${quote(table)} (${keys.map(quote).join(",")}) VALUES (${keys.map((_, i) => "$" + (i + 1)).join(",")})`,
            keys.map((k) =>
              jsonColumns.has(k) && row[k] !== null
                ? JSON.stringify(row[k])
                : row[k],
            ),
          );
        }
      }
      // Deferred stock ledger constraints must pass before records are accepted.
      await target.query("SET CONSTRAINTS ALL IMMEDIATE");
      for (const [table, rows] of rowsByTable)
        requireThat(
          signature(rows) === signature(await snapshot(target, table)),
          "RECORD_VERIFICATION_FAILED",
        );
      for (const table of tableOrder) {
        const columns = (
          await target.query(
            "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1",
            [table],
          )
        ).rows;
        for (const { column_name: column } of columns) {
          const sequence = (
            await target.query(
              "SELECT pg_get_serial_sequence($1,$2) AS sequence",
              [quote(table), column],
            )
          ).rows[0].sequence;
          if (sequence) {
            const { maximum } = (
              await target.query(
                `SELECT max(${quote(column)}) AS maximum FROM ${quote(table)}`,
              )
            ).rows[0];
            await target.query("SELECT setval($1::regclass,$2,$3)", [
              sequence,
              maximum ?? 1,
              maximum !== null,
            ]);
          }
        }
      }
      await target.query("COMMIT");
    } else await target.query("ROLLBACK");
    await source.query("COMMIT");
    return {
      mode: apply ? "applied" : "dry-run",
      sourceReadOnly: true,
      rows: total,
      tables: tableOrder.length,
      verified: apply,
    };
  } catch (error) {
    await target.query("ROLLBACK").catch(() => {});
    await source.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await source.end().catch(() => {});
    await target.end().catch(() => {});
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    requireThat(
      process.argv.slice(2).every((x) => x === "--apply"),
      "UNKNOWN_ARGUMENT",
    );
    console.log(
      JSON.stringify(
        await transferFeatureDatabase(
          process.env.SOURCE_DATABASE_URL,
          process.env.TARGET_DATABASE_URL,
          { apply: process.argv.includes("--apply") },
        ),
      ),
    );
  } catch (error) {
    console.error(
      "Transfer refused or rolled back:",
      /^[A-Z_]+$/.test(error.message)
        ? error.message
        : (error.code ?? "VALIDATION_FAILED"),
    );
    process.exitCode = 1;
  }
}
