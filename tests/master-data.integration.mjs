import "./isolated-database.mjs";
import assert from "node:assert/strict";
import { test, after } from "node:test";
process.env.FRONTEND_URL = "http://localhost:5173";
const { PrismaClient } = await import("../dist/generated/prisma/client.js");
const { PrismaPg } = await import("@prisma/adapter-pg");
const { AuthService } = await import("../dist/auth/service.js");
const { seedCatalog } = await import("../dist/auth/catalog.js");
const { hashPassword } = await import("../dist/auth/security.js");
const { Stage3Service } = await import("../dist/stage3/service.js");
const { createApp } = await import("../dist/app.js");
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
await seedCatalog(db);
const stamp = Date.now().toString(36),
  password = "Isolated-master-fixture-2026!";
const hash = await hashPassword(password),
  auth = new AuthService(db);
const roles = await db.role.findMany();
const ownerA = await db.productOwner.create({
    data: { ownerName: "Master A " + stamp },
  }),
  ownerB = await db.productOwner.create({
    data: { ownerName: "Master B " + stamp },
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
]) {
  const role = roles.find(
    (r) => r.roleName === (name.startsWith("SELLER") ? "SELLER" : name),
  );
  const u = await db.user.create({
    data: {
      fullName: "Master " + name,
      email: `master-${name.toLowerCase()}-${stamp}@example.invalid`,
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
      name === "WAREHOUSE_STAFF" ? "ANDROID" : "WEB",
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
async function call(path, { method = "GET", role = "ADMIN", body } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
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
async function create(path, body, role = "ADMIN") {
  const r = await call(path, { method: "POST", body, role });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
const productData = (owner = ownerA.id, sku = "SKU-" + stamp) => ({
  ownerId: owner,
  sku,
  productName: "Master product " + stamp,
  unit: "piece",
  weight: 1.25,
});
let product, warehouse, zone, location;
test("all five resource collections reject anonymous requests and unknown fields", async () => {
  for (const kind of [
    "sellers",
    "products",
    "warehouses",
    "zones",
    "locations",
  ]) {
    assert.equal((await call("/" + kind, { role: null })).status, 401);
    assert.equal(
      (
        await call("/" + kind, {
          method: "POST",
          body: { id: 1, active: true, unknown: "bad" },
        })
      ).status,
      422,
    );
    assert.equal((await call("/" + kind + "?page=0")).status, 422);
    assert.equal((await call("/" + kind + "?sortBy=passwordHash")).status, 422);
    assert.equal((await call("/" + kind + "/-1")).status, 422);
  }
});
test("seller CRUD, search, sorting, pagination and audit persist", async () => {
  const s = await create("/sellers", {
    ownerName: "Created " + stamp,
    address: "Test address",
  });
  assert.equal(
    (await db.productOwner.findUnique({ where: { id: s.id } })).address,
    "Test address",
  );
  assert.equal(
    (
      await call("/sellers/" + s.id, {
        method: "PATCH",
        body: { ownerName: "Renamed " + stamp, active: false },
      })
    ).status,
    200,
  );
  const list = await call(
    "/sellers?search=" +
      encodeURIComponent("Renamed " + stamp) +
      "&active=false&sortBy=ownerName&sortOrder=desc&pageSize=1",
  );
  assert.equal(list.body.total, 1);
  assert.equal(list.body.rows[0].id, s.id);
  assert.equal(
    (
      await call("/sellers/" + s.id, {
        method: "PATCH",
        body: { active: true },
      })
    ).status,
    200,
  );
  assert.ok(
    await db.auditLog.findFirst({
      where: {
        tableName: "Product_Owners",
        recordId: s.id,
        actionType: "MASTER_UPDATED",
      },
    }),
  );
});
test("product CRUD and scoped SKU uniqueness survive concurrent attempts", async () => {
  product = await create("/products", productData(), "OFFICE_STAFF");
  const other = await create("/products", productData(ownerB.id));
  assert.notEqual(other.id, product.id);
  const results = await Promise.all([
    call("/products", {
      method: "POST",
      body: productData(ownerA.id, "RACE-" + stamp),
    }),
    call("/products", {
      method: "POST",
      body: productData(ownerA.id, "RACE-" + stamp),
    }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.equal(
    (
      await call("/products/" + product.id, {
        method: "PATCH",
        body: { productName: "Updated " + stamp, minStockLevel: 2 },
      })
    ).status,
    200,
  );
  assert.equal(
    (await db.product.findUnique({ where: { id: product.id } })).minStockLevel,
    2,
  );
});
test("seller list/detail/filter and barcode isolation cannot be bypassed", async () => {
  const list = await call("/products?ownerId=" + ownerB.id, {
    role: "SELLER_A",
  });
  assert.equal(list.body.total, 0);
  const b = await db.product.findFirst({ where: { ownerId: ownerB.id } });
  for (const path of [
    "/products/" + b.id,
    "/products/" + b.id + "/barcodes",
    "/sellers/" + ownerB.id,
  ])
    assert.equal((await call(path, { role: "SELLER_A" })).status, 404);
  assert.equal(
    (await call("/products/" + product.id, { role: "SELLER_A" })).status,
    200,
  );
  assert.equal(
    (await call("/sellers", { role: "SELLER_A" })).body.rows.length,
    1,
  );
  assert.equal(
    (
      await call("/products", {
        method: "POST",
        role: "SELLER_A",
        body: productData(),
      })
    ).status,
    403,
  );
});
test("canonical role grants enforced for master-data changes and Android", async () => {
  assert.equal(
    (
      await call("/products", {
        method: "POST",
        role: "SUPERVISOR",
        body: productData(),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call("/warehouses", {
        method: "POST",
        role: "OFFICE_STAFF",
        body: { warehouseName: "No" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await call("/products", { role: "WAREHOUSE_STAFF" })).status,
    403,
  );
  assert.equal((await call("/products", { role: "SUPERVISOR" })).status, 200);
});
test("strict product validation prevents stock/mass assignment and invalid references", async () => {
  for (const patch of [
    { quantity: 5 },
    { ownerId: 2147483647 },
    { weight: -1 },
    { weight: 0.001 },
    { minStockLevel: 1.5 },
    { unit: "" },
    { ownerId: ownerB.id },
    {},
  ])
    assert.ok(
      [409, 422].includes(
        (
          await call("/products/" + product.id, {
            method: "PATCH",
            body: patch,
          })
        ).status,
      ),
    );
  assert.equal(
    (await call("/products/" + product.id, { method: "DELETE" })).status,
    404,
  );
});
test("barcode create/update uniqueness, filters and foreign-product protection", async () => {
  const barcode = await create(
    "/products/" + product.id + "/barcodes",
    { barcodeValue: "BAR-" + stamp },
    "OFFICE_STAFF",
  );
  assert.equal(
    (
      await call("/products/" + product.id + "/barcodes", {
        method: "POST",
        body: { barcodeValue: "BAR-" + stamp },
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await call("/products/" + product.id + "/barcodes/" + barcode.id, {
        method: "PATCH",
        body: { barcodeValue: "EDIT-" + stamp },
      })
    ).status,
    200,
  );
  assert.equal(
    (await call("/products?barcode=EDIT-" + stamp)).body.rows[0].id,
    product.id,
  );
  const b = await db.product.findFirst({ where: { ownerId: ownerB.id } });
  assert.equal(
    (
      await call("/products/" + b.id + "/barcodes/" + barcode.id, {
        method: "PATCH",
        body: { barcodeValue: "BAD" },
      })
    ).status,
    404,
  );
});
test("warehouse, zone, location CRUD with nested retrieval and duplicate protection", async () => {
  warehouse = await create("/warehouses", {
    warehouseName: "Warehouse " + stamp,
  });
  zone = await create("/zones", { warehouseId: warehouse.id, zoneName: "A" });
  location = await create("/locations", {
    zoneId: zone.id,
    locationCode: "LOC-" + stamp,
    locationType: "STORAGE",
    capacity: 10,
  });
  assert.equal(
    (
      await call("/zones", {
        method: "POST",
        body: { warehouseId: warehouse.id, zoneName: "A" },
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await call("/locations", {
        method: "POST",
        body: {
          zoneId: zone.id,
          locationCode: location.locationCode,
          locationType: "STORAGE",
        },
      })
    ).status,
    409,
  );
  for (const path of [
    "/warehouses/" + warehouse.id + "/zones",
    "/warehouses/" + warehouse.id + "/locations",
    "/zones/" + zone.id + "/locations",
  ])
    assert.equal((await call(path)).body.total, 1);
  for (const [kind, id, patch] of [
    ["warehouses", warehouse.id, { address: "Updated" }],
    ["zones", zone.id, { description: "Updated" }],
    ["locations", location.id, { capacity: 20 }],
  ])
    assert.equal(
      (await call("/" + kind + "/" + id, { method: "PATCH", body: patch }))
        .status,
      200,
    );
});
test("foreign keys, location codes, hierarchy and dependent deactivation protected", async () => {
  assert.equal(
    (
      await call("/zones", {
        method: "POST",
        body: { warehouseId: 2147483647, zoneName: "A" },
      })
    ).status,
    422,
  );
  assert.equal(
    (
      await call("/locations", {
        method: "POST",
        body: {
          zoneId: zone.id,
          locationCode: "bad code",
          locationType: "STORAGE",
        },
      })
    ).status,
    422,
  );
  assert.equal(
    (
      await call("/zones/" + zone.id, {
        method: "PATCH",
        body: { warehouseId: warehouse.id + 1 },
      })
    ).status === 200,
    false,
  );
  assert.equal(
    (
      await call("/warehouses/" + warehouse.id, {
        method: "PATCH",
        body: { active: false },
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await call("/zones/" + zone.id, {
        method: "PATCH",
        body: { active: false },
      })
    ).status,
    409,
  );
});
test("unused records deactivate and reactivate; inactive parents reject children", async () => {
  for (const [kind, data] of [
    ["products", productData(ownerA.id, "INACTIVE-" + stamp)],
    ["warehouses", { warehouseName: "Inactive " + stamp }],
    ["zones", { warehouseId: warehouse.id, zoneName: "Unused" }],
    [
      "locations",
      { zoneId: zone.id, locationCode: "UNUSED-" + stamp, locationType: "STORAGE" },
    ],
  ]) {
    const row = await create("/" + kind, data);
    assert.equal(
      (
        await call("/" + kind + "/" + row.id, {
          method: "PATCH",
          body: { active: false },
        })
      ).status,
      200,
    );
    assert.equal((await call("/" + kind + "/" + row.id)).body.active, false);
    if (kind === "warehouses")
      assert.equal(
        (
          await call("/zones", {
            method: "POST",
            body: { warehouseId: row.id, zoneName: "No" },
          })
        ).status,
        422,
      );
    assert.equal(
      (
        await call("/" + kind + "/" + row.id, {
          method: "PATCH",
          body: { active: true },
        })
      ).status,
      200,
    );
  }
});
test("historical product identity and stock location changes are blocked; records retained", async () => {
  await db.inventoryLot.create({
    data: { productId: product.id, lotNumber: "HIST-" + stamp },
  });
  assert.equal(
    (
      await call("/products/" + product.id, {
        method: "PATCH",
        body: { tracksLot: true },
      })
    ).status,
    409,
  );
  const service = new Stage3Service(db);
  await service.adjust({ userId: users.ADMIN.id }, "master-adjust-" + stamp, {
    productId: product.id,
    locationId: location.id,
    lotId: null,
    quantity: 3,
    direction: "IN",
    reason: "Isolated test",
  });
  for (const patch of [
    { active: false },
    { locationCode: "MOVED-" + stamp },
    { capacity: 2 },
  ])
    assert.equal(
      (
        await call("/locations/" + location.id, {
          method: "PATCH",
          body: patch,
        })
      ).status,
      409,
    );
  assert.equal(
    (
      await call("/products/" + product.id, {
        method: "PATCH",
        body: { active: false },
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await db.inventoryBalance.findFirst({
        where: { productId: product.id, locationId: location.id },
      })
    ).quantityOnHand,
    3,
  );
});
test("inactive master records cannot enter new receiving or inventory work", async () => {
  const p = await create("/products", productData(ownerA.id, "OFF-" + stamp));
  await call("/products/" + p.id, { method: "PATCH", body: { active: false } });
  const service = new Stage3Service(db);
  await assert.rejects(
    service.adjust({ userId: users.ADMIN.id }, "inactive-adjust-" + stamp, {
      productId: p.id,
      locationId: location.id,
      lotId: null,
      quantity: 1,
      direction: "IN",
      reason: "Test",
    }),
    /Active product/,
  );
});

test("units and barcode lists paginate, search and preserve seller isolation", async () => {
  await create("/products", {
    ...productData(ownerB.id, "UNIT-" + stamp),
    unit: "private-unit-" + stamp,
  });
  const result = await call("/product-units?search=private-unit-" + stamp, {
    role: "SELLER_A",
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.total, 0);
  assert.equal(
    (
      await call("/product-units?search=private-unit-" + stamp, {
        role: "SELLER_B",
      })
    ).body.total,
    1,
  );
  const barcode = await create("/products/" + product.id + "/barcodes", {
    barcodeValue: "SECOND-" + stamp,
  });
  const result2 = await call(
    "/products/" + product.id + "/barcodes?pageSize=1&sortOrder=desc",
  );
  assert.equal(result2.body.rows.length, 1);
  assert.equal(result2.body.total, 2);
  assert.equal(
    (await call("/products/" + product.id + "/barcodes/" + barcode.id)).body.id,
    barcode.id,
  );
  assert.equal(
    (await call("/products/" + product.id + "/barcodes", { method: "POST" }))
      .status,
    422,
  );
});
test("duplicate barcode/location races produce one success and one conflict", async () => {
  for (const [path, body] of [
    [
      "/products/" + product.id + "/barcodes",
      { barcodeValue: "RACEBAR-" + stamp },
    ],
    [
      "/locations",
      {
        zoneId: zone.id,
        locationCode: "RACELOC-" + stamp,
        locationType: "STORAGE",
      },
    ],
  ]) {
    const results = await Promise.all([
      call(path, { method: "POST", body }),
      call(path, { method: "POST", body }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  }
});
test("seller deactivation preserves associations and revokes sessions; reactivation restores login", async () => {
  const s = await create("/sellers", { ownerName: "Deactivate " + stamp });
  const role = roles.find((r) => r.roleName === "SELLER");
  const u = await db.user.create({
    data: {
      fullName: "Deactivate seller",
      email: "inactive-master-" + stamp + "@example.invalid",
      passwordHash: hash,
      ownerId: s.id,
      userRoles: { create: { roleId: role.id } },
    },
  });
  const session = await auth.login({ email: u.email, password }, "WEB");
  assert.equal(
    (
      await call("/sellers/" + s.id, {
        method: "PATCH",
        body: { active: false },
      })
    ).status,
    200,
  );
  await assert.rejects(() => auth.authenticate(session.accessToken));
  await assert.rejects(() => auth.login({ email: u.email, password }, "WEB"));
  assert.equal(
    (await db.user.findUnique({ where: { id: u.id } })).ownerId,
    s.id,
  );
  assert.equal(
    (
      await call("/sellers/" + s.id, {
        method: "PATCH",
        body: { active: true },
      })
    ).status,
    200,
  );
  assert.ok(
    (await auth.login({ email: u.email, password }, "WEB")).accessToken,
  );
});
test("receipt creation and product deactivation serialize safely", async () => {
  const p = await create(
    "/products",
    productData(ownerA.id, "RECEIVE-RACE-" + stamp),
  );
  const service = new Stage3Service(db);
  const results = await Promise.allSettled([
    call("/products/" + p.id, { method: "PATCH", body: { active: false } }),
    service.createReceipt(
      { userId: users.ADMIN.id },
      "master-receive-race-" + stamp,
      {
        ownerId: ownerA.id,
        warehouseId: warehouse.id,
        referenceNo: "MASTER-RACE-" + stamp,
        items: [{ sku: p.sku, expectedQuantity: 1 }],
      },
    ),
  ]);
  const current = await db.product.findUnique({ where: { id: p.id } });
  const receipt = await db.goodsReceipt.findUnique({
    where: { referenceNo: "MASTER-RACE-" + stamp },
  });
  assert.ok(current.active || !receipt);
  if (receipt) assert.equal(results[0].value.status, 409);
  else assert.equal(results[1].status, "rejected");
});
test("failed mutation rolls back audit and does not disclose internal errors; CSRF preserved", async () => {
  const before = await db.auditLog.count({
    where: { userId: users.ADMIN.id, tableName: "Products" },
  });
  const bad = await call("/products", { method: "POST", body: productData() });
  assert.equal(bad.status, 409);
  assert.deepEqual(Object.keys(bad.body), ["error"]);
  assert.equal(
    await db.auditLog.count({
      where: { userId: users.ADMIN.id, tableName: "Products" },
    }),
    before,
  );
  const response = await fetch(base + "/products", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://untrusted.invalid",
      Authorization: "Bearer " + tokens.ADMIN,
    },
    body: JSON.stringify(productData()),
  });
  assert.equal(response.status, 403);
});

test("product search, active filter and multi-page sorting return deterministic results", async () => {
  for (const suffix of ["C", "A", "B"])
    await create("/products", {
      ...productData(ownerA.id, `SORT-${stamp}-${suffix}`),
      productName: `Sort ${stamp}`,
      active: suffix !== "C",
    });
  const path =
    "/products?ownerId=" +
    ownerA.id +
    "&search=" +
    encodeURIComponent("sort " + stamp) +
    "&pageSize=1&sortBy=sku";
  const second = await call(path + "&page=2");
  assert.equal(second.body.total, 3);
  assert.equal(second.body.rows[0].sku, `SORT-${stamp}-B`);
  const descending = await call(path + "&sortOrder=desc");
  assert.equal(descending.body.rows[0].sku, `SORT-${stamp}-C`);
  const active = await call(path + "&active=true");
  assert.equal(active.body.total, 2);
  assert.equal(active.body.rows[0].sku, `SORT-${stamp}-A`);
  assert.equal(
    (
      await call(
        "/products?search=" + encodeURIComponent(stamp) + "&warehouseId=1",
      )
    ).status,
    422,
  );
});

test("BIN is a physical code, never an operational type", async () => {
  const body = {zoneId:zone.id,locationCode:"BIN-"+stamp,locationType:"BIN"};
  assert.equal((await call("/locations",{method:"POST",body})).status,422);
  for (const locationType of ["STORAGE","STAGING","QUARANTINE"]) {
    const row = await create("/locations",{...body,locationCode:body.locationCode+"-"+locationType,locationType});
    assert.equal(row.locationType,locationType);
    assert.equal(row.locationCode,body.locationCode+"-"+locationType);
  }
});
