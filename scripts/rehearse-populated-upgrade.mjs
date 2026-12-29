// Rehearsal only. Work on a new database cloned from the isolated Stage 3 fixture.
// Never accepts a destination URL or a development database name.
import pg from "pg";
import { createHash, randomBytes } from "node:crypto";
import { readFile, readdir, mkdtemp, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const source = process.env.STAGE3_DATABASE_URL;
assert.ok(
  /^postgresql:\/\/stage3@127\.0\.0\.1:55438\/siamhub_stage3$/.test(
    source ?? "",
  ),
  "Requires the isolated local Stage 3 fixture",
);
const name = "reconcile_" + randomBytes(6).toString("hex");
const quote = (s) => '"' + s.replaceAll('"', '""') + '"';
const migrations = (await readdir("prisma/migrations"))
  .filter((n) => /^\d{14}_/.test(n))
  .sort();
assert.equal(migrations.length, 16);
async function connect(database) {
  const url = new URL(source);
  url.pathname = "/" + database;
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  return client;
}
async function verifyHistory(c, count) {
  const { rows } = await c.query(
    "SELECT migration_name,checksum,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY migration_name",
  );
  assert.equal(rows.length, count);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.migration_name, migrations[i]);
    assert.ok(row.finished_at && !row.rolled_back_at);
    const sql = await readFile(
      "prisma/migrations/" + migrations[i] + "/migration.sql",
    );
    assert.equal(row.checksum, createHash("sha256").update(sql).digest("hex"));
  }
}

async function restore(c) {
  // Preserve original numeric precision and timestamps by doing the copy inside PostgreSQL.
  const { rows } = await c.query(`
    SELECT table_name, array_agg(column_name::text ORDER BY ordinal_position) AS cols
    FROM information_schema.columns WHERE table_schema='legacy8' AND table_name <> '_prisma_migrations'
    GROUP BY table_name ORDER BY table_name`);
  assert.equal(rows.length, 36);
  const { rows: edges } = await c.query(`
    SELECT child.relname AS child, parent.relname AS parent
    FROM pg_constraint f JOIN pg_class child ON f.conrelid=child.oid
    JOIN pg_class parent ON f.confrelid=parent.oid
    WHERE f.contype='f' AND f.connamespace='public'::regnamespace`);
  const remaining = new Set(rows.map((r) => r.table_name));
  const approvals = "approval_requests",
    items = "Goods_Receipt_Items";
  const invalid = await c.query(`
    SELECT count(*) FROM legacy8.approval_requests a
    LEFT JOIN legacy8."Goods_Receipt_Items" i USING(approval_id)
    LEFT JOIN legacy8."Inventory_Balances" b ON b.balance_id=a.reference_id
    WHERE NOT CASE a.request_type
      WHEN 'RECEIVING_DISCREPANCY' THEN i.grn_item_id IS NOT DISTINCT FROM a.reference_id
      WHEN 'STOCK_ADJUSTMENT' THEN b.balance_id IS NOT NULL AND i.approval_id IS NULL
      ELSE false END`);
  assert.equal(invalid.rows[0].count, "0", "Unresolved legacy approval target");
  while (remaining.size) {
    const table = [...remaining].find(
      (t) =>
        !edges.some(
          (e) =>
            e.child === t &&
            remaining.has(e.parent) &&
            !(t === items && e.parent === approvals),
        ),
    );
    assert.ok(table, "Unrecognized circular foreign keys");
    const cols = rows.find((r) => r.table_name === table).cols;
    const from = cols.map((col) => {
      if (table === items && col === "approval_id") return "NULL";
      if (table === "STORAGE_LOCATIONS" && col === "location_type")
        return "location_type::text::public.location_type";
      return quote(col);
    });
    const to = cols.map(quote);
    if (table === approvals) {
      to.push("goods_receipt_item_id");
      from.push(
        "CASE WHEN request_type='RECEIVING_DISCREPANCY' THEN reference_id END",
      );
    }
    await c.query(
      `INSERT INTO public.${quote(table)} (${to}) SELECT ${from} FROM legacy8.${quote(table)}`,
    );
    remaining.delete(table);
  }
  await c.query(`UPDATE public."Goods_Receipt_Items" i SET approval_id=a.approval_id
    FROM public.approval_requests a WHERE a.goods_receipt_item_id=i.grn_item_id`);
  await c.query("SET CONSTRAINTS ALL IMMEDIATE");
  const { rows: sequences } = await c.query(`
    SELECT sequencename, last_value FROM pg_sequences WHERE schemaname='legacy8'`);
  for (const { sequencename, last_value } of sequences) {
    if (last_value === null) continue;
    assert.ok(/^\d+$/.test(last_value));
    await c.query(
      `ALTER SEQUENCE public.${quote(sequencename)} RESTART WITH ${BigInt(last_value) + 1n}`,
    );
  }
  let total = 0;
  for (const { table_name: t, cols } of rows) {
    // Text projection also compares JSON fields without relying on a JSON equality operator.
    const projection = cols.map((col) => quote(col) + "::text");
    const select = (schema) =>
      `SELECT ${projection} FROM ${schema}.${quote(t)}`;
    const old = select("legacy8"),
      current = select("public");
    const {
      rows: [result],
    } = await c.query(`
      SELECT (SELECT count(*) FROM public.${quote(t)}) AS n,
      EXISTS ((${old} EXCEPT ALL ${current}) UNION ALL (${current} EXCEPT ALL ${old})) AS changed`);
    assert.ok(!result.changed, "Row mismatch in " + t);
    total += Number(result.n);
    console.log(t, result.n);
  }
  const {
    rows: [links],
  } = await c.query(`
    SELECT count(*) FILTER (WHERE a.request_type='RECEIVING_DISCREPANCY'
      AND a.goods_receipt_item_id=a.reference_id AND i.approval_id=a.approval_id) AS discrepancies,
      count(*) FILTER (WHERE a.request_type='STOCK_ADJUSTMENT'
      AND a.goods_receipt_item_id IS NULL AND b.balance_id IS NOT NULL) AS adjustments,
      count(*) AS approvals
    FROM public.approval_requests a
    LEFT JOIN public."Goods_Receipt_Items" i ON i.grn_item_id=a.goods_receipt_item_id
    LEFT JOIN public."Inventory_Balances" b ON b.balance_id=a.reference_id`);
  assert.equal(
    Number(links.discrepancies) + Number(links.adjustments),
    Number(links.approvals),
  );
  assert.ok(
    Number(links.discrepancies) > 0 && Number(links.adjustments) > 0,
    "Both approval types must be exercised",
  );
  console.log("Verified links", links);
  const {
    rows: [stock],
  } = await c.query(`
    SELECT sum(quantity_on_hand) AS physical, sum(quantity_allocated) AS reserved,
      count(*) FILTER (WHERE quantity_allocated<0 OR quantity_on_hand<quantity_allocated) AS invalid
    FROM public."Inventory_Balances"`);
  assert.equal(stock.invalid, "0");
  console.log("Verified stock", stock);
  console.log("Exact original projections verified", total);
}

async function run() {
  const admin = await connect("postgres");
  try {
    await admin.query(`CREATE DATABASE ${quote(name)} TEMPLATE siamhub_stage3`);
  } finally {
    await admin.end();
  }
  console.log("Isolated clone", name);
  const c = await connect(name);
  try {
    await verifyHistory(c, 8);
    await c.query("BEGIN");
    await c.query("ALTER SCHEMA public RENAME TO legacy8");
    await c.query("CREATE SCHEMA public");
    await c.query("REVOKE ALL ON SCHEMA legacy8 FROM PUBLIC");
    await c.query("COMMIT");
    const url = new URL(source);
    url.pathname = "/" + name;
    const cli = (...args) =>
      spawnSync(resolve("node_modules/.bin/prisma"), args, {
        env: { ...process.env, DATABASE_URL: url.href },
        encoding: "utf8",
      });
    const deploy = cli("migrate", "deploy");
    assert.equal(deploy.status, 0, "Prisma deploy failed on clone");
    await verifyHistory(c, 16);
    // Isolated experiment only. BIN retains its original label and no new eligibility.
    await c.query("ALTER TYPE public.location_type ADD VALUE 'BIN'");
    await c.query("BEGIN");
    await restore(c);
    await c.query("COMMIT");
    console.log("Verified transfer committed to clone only");
    assert.equal(cli("migrate", "status").status, 0);
    const diff = (file) =>
      cli(
        "migrate",
        "diff",
        "--from-config-datasource",
        "--to-schema",
        file,
        "--exit-code",
      );
    const canonical = "prisma/schema.prisma";
    const original = diff(canonical);
    assert.equal(
      original.status,
      2,
      "Expected the rehearsal-only BIN deviation",
    );
    const folder = await mkdtemp(resolve(tmpdir(), "siamhub-bin-"));
    const schema = resolve(folder, "schema.prisma");
    const text = await readFile(canonical, "utf8");
    await writeFile(
      schema,
      text.replace(
        /enum LocationType \{([\s\S]*?)@@map/,
        "enum LocationType {$1BIN\n  @@map",
      ),
    );
    assert.equal(
      diff(schema).status,
      0,
      "Unexpected drift beyond the isolated BIN enum",
    );
    console.log("Migration status current. Only modeled difference is BIN.");
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    await c.end();
  }
}
run().catch((error) => {
  console.error(
    error.code,
    error.constraint,
    error.code === "ERR_ASSERTION"
      ? error.message
      : error.stack?.split("\n").find((s) => s.includes(" at ")),
  );
  process.exitCode = 1;
});
