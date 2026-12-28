import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";

// Intentionally fixed to the disposable test cluster; never reads DATABASE_URL or .env.
const base = "postgresql://integration@127.0.0.1:55437/";
const db = new pg.Client({ connectionString: base + "siamhub_integration" });
await db.connect();
try {
  const migrations = await db.query(
    'SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY migration_name',
  );
  assert.equal(migrations.rowCount, 3);
  const tables = await db.query(
    "SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'",
  );
  assert.equal(tables.rows[0].count, 14);
  await db.query("BEGIN");
  const owner = (
    await db.query(
      'INSERT INTO "Product_Owners" (owner_name) VALUES ($1) RETURNING owner_id',
      ["Integration fixture"],
    )
  ).rows[0].owner_id;
  const product = (
    await db.query(
      'INSERT INTO "Products" (owner_id, sku, product_name, unit) VALUES ($1, $2, $3, $4) RETURNING product_id',
      [owner, "FIXTURE-SKU", "Fixture", "unit"],
    )
  ).rows[0].product_id;
  async function violates(sql, args, code) {
    await db.query("SAVEPOINT constraint_probe");
    await assert.rejects(db.query(sql, args), (error) => error.code === code);
    await db.query("ROLLBACK TO SAVEPOINT constraint_probe");
  }
  await violates(
    'INSERT INTO "Products" (owner_id, sku, product_name, unit) VALUES ($1, $2, $3, $4)',
    [owner, "FIXTURE-SKU", "Duplicate", "unit"],
    "23505",
  );
  await violates(
    'INSERT INTO "Products" (owner_id, sku, product_name, unit) VALUES (-1, $1, $2, $3)',
    ["BAD-FK", "Invalid", "unit"],
    "23503",
  );
  await violates(
    'INSERT INTO "Users" (full_name, email) VALUES ($1, $2)',
    ["Fixture", "fixture@example.invalid"],
    "23502",
  );
  await db.query(
    'INSERT INTO "Product_Barcodes" (product_id, barcode_value) VALUES ($1, $2)',
    [product, "FIXTURE-BARCODE"],
  );
  await violates(
    'INSERT INTO "Product_Barcodes" (product_id, barcode_value) VALUES ($1, $2)',
    [product, "FIXTURE-BARCODE"],
    "23505",
  );
  await violates(
    'DELETE FROM "Product_Owners" WHERE owner_id = $1',
    [owner],
    "23503",
  );
  await db.query('DELETE FROM "Products" WHERE product_id = $1', [product]);
  assert.equal(
    (
      await db.query('SELECT * FROM "Product_Barcodes" WHERE product_id = $1', [
        product,
      ])
    ).rowCount,
    0,
  );
  const warehouse = (
    await db.query(
      'INSERT INTO "WAREHOUSES" (warehouse_name) VALUES ($1) RETURNING warehouse_id',
      ["Fixture"],
    )
  ).rows[0].warehouse_id;
  const zone = (
    await db.query(
      'INSERT INTO "WAREHOUSE_ZONES" (warehouse_id, zone_name) VALUES ($1, $2) RETURNING zone_id',
      [warehouse, "A"],
    )
  ).rows[0].zone_id;
  await violates(
    'INSERT INTO "WAREHOUSE_ZONES" (warehouse_id, zone_name) VALUES ($1, $2)',
    [warehouse, "A"],
    "23505",
  );
  await db.query(
    'INSERT INTO "STORAGE_LOCATIONS" (zone_id, location_code, location_type) VALUES ($1, $2, $3)',
    [zone, "FIXTURE-LOCATION", "BIN"],
  );
  await violates(
    'DELETE FROM "WAREHOUSE_ZONES" WHERE zone_id = $1',
    [zone],
    "23503",
  );
  await db.query("ROLLBACK");
  console.log(
    "PASS: 14 tables, 3 applied migrations, required fields, uniqueness, foreign keys, RESTRICT and CASCADE checks; fixture transaction rolled back.",
  );

  // A separate empty database reproduces the legacy populated-user migration safely.
  await db.query("CREATE DATABASE siamhub_legacy_probe");
  const legacy = new pg.Client({
    connectionString: base + "siamhub_legacy_probe",
  });
  await legacy.connect();
  try {
    await legacy.query(
      await readFile(
        new URL(
          "../prisma/migrations/20261109181417_init/migration.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await legacy.query(
      'INSERT INTO "User" (id, name, email, role, "updatedAt") VALUES ($1, $2, $3, $4, NOW())',
      ["fixture-legacy-id", "Fixture", "legacy@example.invalid", "STAFF"],
    );
    await legacy.query("BEGIN");
    const stage1 = await readFile(
      new URL(
        "../prisma/migrations/20261129160231_stage1_user_rbac_audit_approval/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    await assert.rejects(
      legacy.query(stage1),
      (error) => error.code === "23502" && /password_hash/.test(error.message),
    );
    await legacy.query("ROLLBACK");
    assert.equal(
      (await legacy.query('SELECT id FROM "User"')).rows[0].id,
      "fixture-legacy-id",
    );
    console.log(
      "CONFIRMED BLOCKER: Stage 1 fails on populated legacy User rows (23502, password_hash). Test rolled back; fixture ID preserved.",
    );
  } finally {
    await legacy.end();
  }
} finally {
  await db.end();
}
