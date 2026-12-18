import assert from "node:assert/strict";
import { after } from "node:test";
assert.equal(
  process.env.STAGE3_DATABASE_URL,
  "postgresql://stage3@127.0.0.1:55438/siamhub_stage3",
  "Only isolated database allowed",
);
process.env.DATABASE_URL = process.env.STAGE3_DATABASE_URL;
process.env.FRONTEND_URL = "http://localhost:5173";
const { PrismaClient } = await import("../dist/generated/prisma/client.js");
const { PrismaPg } = await import("@prisma/adapter-pg");
const { AuthService } = await import("../dist/auth/service.js");
const { seedCatalog } = await import("../dist/auth/catalog.js");
const { hashPassword } = await import("../dist/auth/security.js");
const { createApp } = await import("../dist/app.js");
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
await seedCatalog(db);
const stamp = Date.now().toString(36),
  password = "Isolated-receiving-fixture-2026!";
const hash = await hashPassword(password),
  auth = new AuthService(db);
const roles = await db.role.findMany();
const ownerA = await db.productOwner.create({
    data: { ownerName: "Receiving A " + stamp },
  }),
  ownerB = await db.productOwner.create({
    data: { ownerName: "Receiving B " + stamp },
  });
const tokens = {},
  users = {};
for (const name of [
  "ADMIN",
  "SUPERVISOR",
  "OFFICE_STAFF",
  "SELLER_A",
  "SELLER_B",
  "WAREHOUSE_STAFF",
  "WAREHOUSE_OTHER",
]) {
  const role = roles.find(
    (r) => r.roleName === (name.startsWith("SELLER") ? "SELLER" : name === "WAREHOUSE_OTHER" ? "WAREHOUSE_STAFF" : name),
  );
  const u = await db.user.create({
    data: {
      fullName: "Receiving " + name,
      email: `receiving-${name.toLowerCase()}-${stamp}@example.invalid`,
      passwordHash: hash,
      ownerId:
        name === "SELLER_A"
          ? ownerA.id
          : name === "SELLER_B"
            ? ownerB.id
            : null,
      userRoles: { create: { roleId: role.id } },
    },
  });
  users[name] = u;
  tokens[name] = (
    await auth.login(
      { email: u.email, password },
      name.startsWith("WAREHOUSE") ? "ANDROID" : "WEB",
    )
  ).accessToken;
}
const server = createApp(
  { checkDatabase: async () => [], checkAI: async () => ({}) },
  auth,
).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const base = `http://127.0.0.1:${server.address().port}/api`;
after(async () => {
  await new Promise((r) => server.close(r));
  await db.$disconnect();
});
async function call(path, { method = "GET", role = "ADMIN", body, key: requestKey = key(), headers = {} } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": requestKey,
      ...headers,
      ...(role ? { Authorization: "Bearer " + tokens[role] } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: r.status,
    body: r.headers.get("content-type")?.includes("json")
      ? await r.json()
      : null,
  };
}

let sequence = 0;
const key = () => `receiving-${stamp}-${++sequence}`;
async function ok(path, method = "GET", body, role = "OFFICE_STAFF", expected = 200, extra = {}) {
  const r = await call(path, { method, body, role, ...extra });
  assert.equal(r.status, expected, JSON.stringify(r.body)); return r.body;
}
async function fixture({ tracked = false, draft = false } = {}) {
  const suffix = key();
  const wh = await db.warehouse.create({ data: { warehouseName: suffix } });
  const zone = await db.warehouseZone.create({ data: { warehouseId: wh.id, zoneName: suffix } });
  const locations = [];
  for (let i = 0; i < 2; i++) locations.push(await db.storageLocation.create({ data: {
    zoneId: zone.id, locationCode: `${suffix}-${i}`, locationType: "BIN", capacity: 1000,
  } }));
  const product = await db.product.create({ data: { ownerId: ownerA.id, sku: suffix,
    productName: suffix, unit: "piece", tracksLot: tracked, tracksExpiry: tracked,
    barcodes: { create: { barcodeValue: suffix } },
  } });
  const input = { ownerId: ownerA.id, warehouseId: wh.id, referenceNo: suffix, draft,
    items: [{ sku: product.sku, expectedQuantity: 10 }] };
  const receipt = await ok("/receipts", "POST", input, "OFFICE_STAFF", 201);
  return { wh, zone, locations, product, input, receipt, item: receipt.items[0] };
}
async function assign(f, role = "WAREHOUSE_STAFF") {
  return ok(`/receipts/${f.receipt.id}/assign`, "POST", { assignedToId: users[role].id }, "SUPERVISOR");
}
function inspection(f, overrides = {}) {
  return { itemId: f.item.id, barcode: f.product.sku, receivedQuantity: 10, acceptedQuantity: 10,
    damagedQuantity: 0, rejectedQuantity: 0, ...overrides };
}
async function ready(f) {
  await assign(f);
  await ok(`/receipts/${f.receipt.id}/inspect`, "POST", inspection(f), "WAREHOUSE_STAFF");
  await ok(`/receipts/${f.receipt.id}/complete`, "POST", {}, "WAREHOUSE_STAFF");
}
async function task(f, quantity = 10, location = 0) {
  return ok("/putaway-tasks", "POST", { receiptItemId: f.item.id, locationId: f.locations[location].id,
    assignedToId: users.WAREHOUSE_STAFF.id, quantity }, "SUPERVISOR", 201);
}
function completion(f, task, location = 0) {
  return { productId: f.product.id, lotId: null, sku: f.product.sku,
    locationCode: f.locations[location].locationCode, quantity: task.quantity };
}
async function stock(f) {
  return (await db.inventoryBalance.aggregate({ where: { productId: f.product.id }, _sum: { quantityOnHand: true } }))._sum.quantityOnHand ?? 0;
}

export { AuthService, assign, auth, base, call, completion, createApp, db, fixture, inspection, key, ok, ownerA, ownerB, password, ready, stock, task, tokens, users };
