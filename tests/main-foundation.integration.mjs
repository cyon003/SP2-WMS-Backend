import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {
  mkdtemp,
  mkdir,
  copyFile,
  readdir,
  writeFile,
  readFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { seed } from "./fixtures/reconciliation-seed.mjs";
import { transferFeatureDatabase } from "../scripts/transfer-feature-database.mjs";
const { hashPassword } = await import("../dist/auth/security.js");
const { PrismaClient } = await import("../dist/generated/prisma/client.js");
const { PrismaPg } = await import("@prisma/adapter-pg");
const { AuthService } = await import("../dist/auth/service.js");
const root = resolve(".");
const base = process.env.FOUNDATION_DATABASE_URL;
assert.ok(base, "Set FOUNDATION_DATABASE_URL to the isolated rehearsal server");
const parsed = new URL(base);
assert.equal(parsed.hostname, "127.0.0.1");
assert.equal(parsed.port, "55438");
const extension = "20261205010000_authentication_inventory_extensions";
const names = (
  await readdir(join(root, "prisma/migrations"), { withFileTypes: true })
)
  .filter((x) => x.isDirectory())
  .map((x) => x.name)
  .sort();
const dir = await mkdtemp(join(tmpdir(), "siamhub-foundation-"));
// Keep pre-catalog and returns-first histories so both deployment orders can be tested on existing records.
for (const kind of [
  "main",
  "feature",
  "foundation",
  "lifecycle",
  "catalog-base",
  "returns-base",
  "full",
]) {
  for (const name of kind === "feature"
    ? names.slice(0, 3)
    : kind === "main"
      ? names.filter((n) => n < extension)
      : kind === "foundation"
        ? names.filter((n) => n <= extension)
        : kind === "lifecycle"
          ? names.slice(0, 8)
          : kind === "catalog-base"
            ? names.filter(
                (n) => n < "20261230010000_product_images_categories",
              )
            : kind === "returns-base"
              ? names.filter(
                  (n) => n !== "20261230010000_product_images_categories",
                )
              : names) {
    await mkdir(join(dir, kind, name), { recursive: true });
    await copyFile(
      join(root, "prisma/migrations", name, "migration.sql"),
      join(dir, kind, name, "migration.sql"),
    );
  }
  if (kind === "feature")
    for (const filename of await readdir("tests/fixtures/feature-migrations")) {
      const name = filename.replace(/\.sql$/, "");
      await mkdir(join(dir, kind, name));
      await copyFile(
        join(root, "tests/fixtures/feature-migrations", filename),
        join(dir, kind, name, "migration.sql"),
      );
    }
  await writeFile(
    join(dir, kind, "migration_lock.toml"),
    'provider = "postgresql"\n',
  );
}
const admin = new pg.Client({ connectionString: base });
await admin.connect();
let counter = 0;
async function database() {
  const name = `foundation_${Date.now()}_${counter++}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const u = new URL(base);
  u.pathname = "/" + name;
  return u.href;
}
async function client(url) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  return c;
}
async function deploy(kind, url) {
  const config = join(dir, `config-${counter++}.ts`);
  await writeFile(
    config,
    `import {defineConfig} from ${JSON.stringify(join(root, "node_modules/prisma/config.js"))}; export default defineConfig({schema:${JSON.stringify(join(root, "prisma/schema.prisma"))},migrations:{path:${JSON.stringify(join(dir, kind))}},datasource:{url:${JSON.stringify(url)}}});`,
  );
  const r = spawnSync(
    join(root, "node_modules/.bin/prisma"),
    ["migrate", "deploy", "--config", config],
    { cwd: root, encoding: "utf8" },
  );
  return { status: r.status, log: r.stdout + r.stderr };
}
async function snapshot(c) {
  const result = {};
  for (const { tablename: t } of (
    await c.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'_prisma_migrations' ORDER BY tablename",
    )
  ).rows) {
    result[t] = (
      await c.query(`SELECT row_to_json(t) AS row FROM "${t}" t`)
    ).rows.map((r) => r.row);
  }
  return result;
}
try {
  await test("eight-migration upgrade preserves sessions and refresh credentials", async () => {
    const url = await database();
    assert.equal((await deploy("lifecycle", url)).status, 0);
    const c = await client(url);
    try {
      await c.query(`
        INSERT INTO "Users" (full_name,email,password_hash) VALUES ('Fixture','session@example.invalid','fixture-only');
        INSERT INTO auth_sessions (id,"userId",channel,"accessHash","accessExpiresAt","expiresAt","idleExpiresAt","idleSeconds")
        VALUES ('test-session',1,'WEB',repeat('a',64),now(),now(),now(),600);
        INSERT INTO refresh_credentials (hash,"sessionId") VALUES (repeat('b',64),'test-session');
      `);
      const before = await snapshot(c);
      const result = await deploy("full", url);
      assert.equal(result.status, 0, result.log);
      const after = await snapshot(c);
      for (const table of ["Users", "auth_sessions", "refresh_credentials"])
        assert.deepEqual(after[table], before[table]);
    } finally {
      await c.end();
    }
  });
  await test("main master records upgrade without changing existing values", async () => {
    const url = await database();
    assert.equal((await deploy("main", url)).status, 0);
    const c = await client(url);
    try {
      await c.query(
        `INSERT INTO "Users" (full_name,email,password_hash) VALUES ('Preserved administrator','preserved@example.invalid','fixture-only'); INSERT INTO "Roles" (role_name) VALUES ('ADMIN'); INSERT INTO "User_Roles" VALUES (1,1); INSERT INTO "Product_Owners" (owner_name) VALUES ('Preserved owner')`,
      );
      const before = await snapshot(c);
      const result = await deploy("full", url);
      assert.equal(result.status, 0, result.log);
      const after = await snapshot(c);
      for (const [table, rows] of Object.entries(before))
        for (let i = 0; i < rows.length; i++)
          for (const [key, value] of Object.entries(rows[i]))
            assert.deepEqual(after[table][i][key], value);
      // Catalog and damage/return migrations each add two tables to the original 47-table schema.
      assert.equal(Object.keys(after).length, 51);
      assert.deepEqual(after.product_categories, []);
      assert.deepEqual(after.product_images, []);
      // Both independently developed features must start empty without changing legacy records.
      assert.deepEqual(after.damage_reports, []);
      assert.deepEqual(after.stock_returns, []);
    } finally {
      await c.end();
    }
  });
  await test("catalog migration preserves populated sixteen-migration product records", async () => {
    const url = await database();
    assert.equal((await deploy("catalog-base", url)).status, 0);
    const c = await client(url);
    try {
      // Insert ordinary legacy product data before the new nullable classification column exists.
      await c.query(`INSERT INTO "Product_Owners" (owner_name) VALUES ('Catalog preserved owner');
        INSERT INTO "Products" (owner_id,sku,product_name,unit,weight,min_stock_level)
        VALUES (1,'PRESERVED-CATALOG-SKU','Preserved catalog product','piece',1.25,4)`);
      const before = await snapshot(c);
      const upgraded = await deploy("full", url);
      assert.equal(upgraded.status, 0, upgraded.log);
      const after = await snapshot(c);
      // Compare original fields across all original tables; new catalog tables should start empty.
      for (const [table, rows] of Object.entries(before))
        for (let i = 0; i < rows.length; i++)
          for (const [key, value] of Object.entries(rows[i]))
            assert.deepEqual(after[table][i][key], value);
      assert.equal(after.Products[0].category_id, null);
      assert.deepEqual(after.product_categories, []);
      assert.deepEqual(after.product_images, []);
      // Both independently developed features must start empty without changing legacy records.
      assert.deepEqual(after.damage_reports, []);
      assert.deepEqual(after.stock_returns, []);
    } finally {
      await c.end();
    }
  });
  await test("catalog migration preserves records when damage and returns were deployed first", async () => {
    // Main already contains the later-dated returns migration; the older catalog migration must still apply safely.
    const url = await database();
    const initial = await deploy("returns-base", url);
    assert.equal(initial.status, 0, initial.log);
    const c = await client(url);
    try {
      // A pending return records ownership and product links without changing physical stock.
      await c.query(`INSERT INTO "Product_Owners" (owner_name) VALUES ('Existing return owner');
        INSERT INTO "Users" (full_name,email,password_hash) VALUES ('Return fixture','return-upgrade@example.invalid','fixture-only');
        INSERT INTO "WAREHOUSES" (warehouse_name) VALUES ('Existing return warehouse');
        INSERT INTO "Products" (owner_id,sku,product_name,unit) VALUES (1,'RETURN-UPGRADE','Existing return product','piece');
        INSERT INTO stock_returns (owner_id,warehouse_id,product_id,quantity,reason,requested_by)
        VALUES (1,1,1,1,'Existing pending return',1)`);
      const before = await snapshot(c);
      const upgrade = await deploy("full", url);
      assert.equal(upgrade.status, 0, upgrade.log);
      const after = await snapshot(c);
      // Compare every old field and row count, including the pending return and its original IDs.
      for (const [table, rows] of Object.entries(before)) {
        assert.equal(after[table].length, rows.length);
        for (let i = 0; i < rows.length; i++)
          for (const [key, value] of Object.entries(rows[i]))
            assert.deepEqual(after[table][i][key], value);
      }
      assert.equal(after.Products[0].category_id, null);
      assert.deepEqual(after.product_categories, []);
      assert.deepEqual(after.product_images, []);
    } finally {
      await c.end();
    }
  });
  await test("main operational records cause atomic refusal and remain intact", async () => {
    const url = await database();
    assert.equal((await deploy("main", url)).status, 0);
    const c = await client(url);
    try {
      await seed(c, false);
      const before = await snapshot(c);
      const result = await deploy("full", url);
      assert.notEqual(result.status, 0);
      await assert.rejects(
        c.query(
          await readFile(
            join(root, "prisma/migrations", extension, "migration.sql"),
            "utf8",
          ),
        ),
        /MAIN_OPERATIONAL_DATA_REQUIRES_MAPPING/,
      );
      await c.query("ROLLBACK");
      assert.deepEqual(await snapshot(c), before);
    } finally {
      await c.end();
    }
  });
  await test("feature transfer preserves records, IDs and ledger; refuses overwrite", async () => {
    const source = await database(),
      target = await database();
    assert.equal((await deploy("feature", source)).status, 0);
    assert.equal((await deploy("full", target)).status, 0);
    const s = await client(source),
      t = await client(target);
    try {
      await seed(s, true);
      const password = "Isolated-transfer-fixture-2026!";
      await s.query('UPDATE "Users" SET password_hash=$1', [
        await hashPassword(password),
      ]);
      // Expose the original single-owner projection to the merged Prisma reader.
      // A view leaves the historical source table set and records unchanged.
      await s.query(
        'CREATE VIEW "User_Product_Owners" AS SELECT user_id, owner_id FROM "Users" WHERE owner_id IS NOT NULL',
      );
      const sourceDb = new PrismaClient({
        adapter: new PrismaPg({ connectionString: source }),
      });
      try {
        await new AuthService(sourceDb).login(
          { email: "reconcile-admin@example.invalid", password },
          "WEB",
        );
      } finally {
        await sourceDb.$disconnect();
      }
      await s.query(
        `INSERT INTO audit_logs (user_id,action_type,table_name,record_id,new_values) VALUES (1,'FIXTURE','Users',1,'["array",{"nested":true}]'::jsonb)`,
      );
      const before = await snapshot(s);
      const dry = await transferFeatureDatabase(source, target);
      assert.equal(dry.mode, "dry-run");
      assert.equal(
        (await t.query('SELECT count(*) AS n FROM "Users"')).rows[0].n,
        "0",
      );
      const result = await transferFeatureDatabase(source, target, {
        apply: true,
      });
      assert.equal(result.verified, true);
      // The legacy transfer must keep source rows intact and must not invent category or image metadata.
      const transferred = await snapshot(t);
      assert.ok(transferred.Products.length > 0);
      assert.ok(transferred.Products.every((row) => row.category_id === null));
      assert.deepEqual(transferred.product_categories, []);
      assert.deepEqual(transferred.product_images, []);
      assert.deepEqual(await snapshot(s), before);
      assert.equal(
        (await t.query('SELECT goods_receipt_id FROM "Goods_Receipts"')).rows[0]
          .goods_receipt_id,
        before.Goods_Receipts[0].grn_id,
      );
      await assert.rejects(
        transferFeatureDatabase(source, target, { apply: true }),
        /TARGET_NOT_EMPTY/,
      );
      await assert.rejects(
        transferFeatureDatabase(source, source),
        /SOURCE_EQUALS_TARGET/,
      );
      const targetDb = new PrismaClient({
        adapter: new PrismaPg({ connectionString: target }),
      });
      try {
        const login = await new AuthService(targetDb).login(
          { email: "reconcile-admin@example.invalid", password },
          "WEB",
        );
        assert.ok(login);
      } finally {
        await targetDb.$disconnect();
      }
    } finally {
      await s.end();
      await t.end();
    }
  });
  await test("lifecycle migration preserves populated seven-migration master records", async () => {
    const url = await database();
    assert.equal((await deploy("foundation", url)).status, 0);
    const c = await client(url);
    try {
      await c.query(
        `INSERT INTO "Product_Owners" (owner_name) VALUES ('Preserved owner'); INSERT INTO "Products" (owner_id,sku,product_name,unit) VALUES (1,'PRESERVED','Preserved product','piece'); INSERT INTO "WAREHOUSES" (warehouse_name) VALUES ('Preserved warehouse'); INSERT INTO "WAREHOUSE_ZONES" (warehouse_id,zone_name) VALUES (1,'A'); INSERT INTO "STORAGE_LOCATIONS" (zone_id,location_code,location_type) VALUES (1,'PRESERVED','STORAGE')`,
      );
      const before = await snapshot(c);
      const result = await deploy("full", url);
      assert.equal(result.status, 0, result.log);
      const after = await snapshot(c);
      for (const [table, rows] of Object.entries(before)) {
        assert.equal(after[table].length, rows.length);
        for (let i = 0; i < rows.length; i++)
          for (const [key, value] of Object.entries(rows[i]))
            assert.deepEqual(after[table][i][key], value);
      }
      for (const table of [
        "Products",
        "WAREHOUSES",
        "WAREHOUSE_ZONES",
        "STORAGE_LOCATIONS",
      ])
        assert.equal(after[table][0].active, true);
    } finally {
      await c.end();
    }
  });
} finally {
  await admin.end();
}
