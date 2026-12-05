import assert from "node:assert/strict";
import { after, test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/client.js";
import { Stage3Service } from "../dist/stage3/service.js";

// Deliberate guard against ever loading the existing project database by mistake.
assert.equal(
  process.env.STAGE3_DATABASE_URL,
  "postgresql://stage3@127.0.0.1:55438/siamhub_stage3",
  "Set only the disposable Stage 3 database URL",
);
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.STAGE3_DATABASE_URL }),
});
after(async () => {
  await db.$disconnect();
});
let sequence = 0;
const key = () => `stage3-${Date.now()}-${++sequence}`;
async function fixture() {
  const suffix = key();
  const users = {};
  for (const roleName of [
    "ADMIN",
    "SUPERVISOR",
    "OFFICE_STAFF",
    "WAREHOUSE_STAFF",
    "SELLER",
  ]) {
    const role = await db.role.upsert({
      where: { roleName },
      create: { roleName },
      update: {},
    });
    const user = await db.user.create({
      data: {
        fullName: roleName,
        email: `${roleName.toLowerCase()}-${suffix}@example.invalid`,
        passwordHash: "unusable-test-fixture",
        userRoles: { create: { roleId: role.id } },
      },
    });
    users[roleName] = { userId: user.id };
  }
  const owner = await db.productOwner.create({ data: { ownerName: suffix } });
  const foreign = await db.productOwner.create({
    data: { ownerName: `foreign-${suffix}` },
  });
  const warehouse = await db.warehouse.create({
    data: { warehouseName: suffix },
  });
  const zone = await db.warehouseZone.create({
    data: { warehouseId: warehouse.id, zoneName: "A" },
  });
  const locations = [];
  for (const capacity of [100, 100, 2])
    locations.push(
      await db.storageLocation.create({
        data: {
          zoneId: zone.id,
          locationCode: `${suffix}-${capacity}-${locations.length}`,
          locationType: "BIN",
          capacity,
        },
      }),
    );
  const products = [];
  for (const [ownerId, tracked] of [
    [owner.id, false],
    [owner.id, true],
    [foreign.id, false],
  ])
    products.push(
      await db.product.create({
        data: {
          ownerId,
          sku: `SKU-${products.length}`,
          productName: suffix,
          unit: "unit",
          tracksLot: tracked,
          tracksExpiry: tracked,
          minStockLevel: 5,
          barcodes: {
            create: { barcodeValue: `${suffix}-BAR-${products.length}` },
          },
        },
        include: { barcodes: true },
      }),
    );
  let now = new Date("2026-11-30T10:00:00Z");
  const service = new Stage3Service(db, {
    now: () => now,
    ownerIdsForUser: async (userId) =>
      userId === users.SELLER.userId ? [owner.id] : [],
  });
  return {
    db,
    service,
    users,
    owner,
    foreign,
    warehouse,
    zone,
    locations,
    products,
    setNow: (value) => {
      now = new Date(value);
    },
  };
}
async function receipt(f, options = {}) {
  const product = options.product ?? f.products[0];
  return f.service.createReceipt(f.users.OFFICE_STAFF, key(), {
    ownerId: f.owner.id,
    warehouseId: f.warehouse.id,
    referenceNo: key(),
    items: [{ sku: product.sku, expectedQuantity: 10 }],
    ...options.input,
  });
}
async function assigned(f, options = {}) {
  const record = await receipt(f, options);
  await f.service.assignReceipt(
    f.users.SUPERVISOR,
    key(),
    record.id,
    f.users.WAREHOUSE_STAFF.userId,
  );
  return record;
}
function inspection(f, r, overrides = {}) {
  const p = f.products.find((p) => p.id === r.items[0].productId);
  return {
    itemId: r.items[0].id,
    barcode: p.barcodes[0].barcodeValue,
    receivedQuantity: 10,
    acceptedQuantity: 10,
    rejectedQuantity: 0,
    damagedQuantity: 0,
    final: true,
    ...(p.tracksLot ? { lotNumber: key(), expiryDate: "2027-01-01" } : {}),
    ...overrides,
  };
}
async function staged(f, options = {}) {
  const r = await assigned(f, options);
  await f.service.receive(
    f.users.WAREHOUSE_STAFF,
    key(),
    r.id,
    inspection(f, r),
  );
  await f.service.completeReceiving(f.users.WAREHOUSE_STAFF, key(), r.id);
  return r;
}
async function putaway(f, r, quantity = 10, location = f.locations[0]) {
  const item = await db.goodsReceiptItem.findUnique({
    where: { id: r.items[0].id },
  });
  const task = await f.service.createPutaway(f.users.SUPERVISOR, key(), {
    receiptItemId: item.id,
    locationId: location.id,
    assignedToId: f.users.WAREHOUSE_STAFF.userId,
    quantity,
  });
  const input = {
    taskId: task.id,
    productId: item.productId,
    lotId: item.lotId,
    locationCode: location.locationCode,
    quantity,
  };
  return {
    task,
    input,
    complete: () =>
      f.service.completePutaway(f.users.WAREHOUSE_STAFF, key(), input),
  };
}

test("valid create, strict owner/SKU/quantity validation, and draft transitions", async () => {
  const f = await fixture();
  const r = await receipt(f, { input: { draft: true } });
  assert.equal(r.status, "DRAFT");
  await assert.rejects(
    f.service.createReceipt(f.users.OFFICE_STAFF, key(), {
      ownerId: 2147483647,
      warehouseId: f.warehouse.id,
      referenceNo: key(),
      items: [{ sku: "SKU-0", expectedQuantity: 1 }],
    }),
    /owner not found/,
  );
  for (const input of [
    { items: [{ sku: "MISSING", expectedQuantity: 1 }] },
    { items: [{ sku: "SKU-2", expectedQuantity: 1 }] },
    { items: [{ sku: "SKU-0", expectedQuantity: -1 }] },
    { items: [{ sku: "SKU-0", expectedQuantity: 1.5 }] },
  ])
    await assert.rejects(receipt(f, { input }));
  const updated = await f.service.updateDraft(
    f.users.OFFICE_STAFF,
    key(),
    r.id,
    {
      ownerId: f.owner.id,
      warehouseId: f.warehouse.id,
      referenceNo: r.referenceNo,
      items: [{ sku: "SKU-0", expectedQuantity: 12 }],
    },
  );
  assert.equal(updated.status, "PENDING");
  assert.equal(updated.items[0].expectedQuantity, 12);
  await assert.rejects(
    f.service.updateDraft(f.users.OFFICE_STAFF, key(), r.id, {
      ownerId: f.owner.id,
      warehouseId: f.warehouse.id,
      referenceNo: r.referenceNo,
      items: [{ sku: "SKU-0", expectedQuantity: 12 }],
    }),
    /Only drafts/,
  );
});
test("duplicate command replay and conflicting reference/payload protection", async () => {
  const f = await fixture();
  const k = key();
  const input = {
    ownerId: f.owner.id,
    warehouseId: f.warehouse.id,
    referenceNo: key(),
    items: [{ sku: "SKU-0", expectedQuantity: 10 }],
  };
  const [a, b] = await Promise.all([
    f.service.createReceipt(f.users.OFFICE_STAFF, k, input),
    f.service.createReceipt(f.users.OFFICE_STAFF, k, input),
  ]);
  assert.equal(a.id, b.id);
  assert.equal(
    await db.goodsReceipt.count({ where: { referenceNo: input.referenceNo } }),
    1,
  );
  await assert.rejects(
    f.service.createReceipt(f.users.OFFICE_STAFF, k, {
      ...input,
      notes: "changed",
    }),
    /different input/,
  );
  await assert.rejects(
    f.service.createReceipt(f.users.OFFICE_STAFF, key(), input),
    /already exists/,
  );
});
test("partial snapshots, barcode validation, damage and supervisor review", async () => {
  const f = await fixture();
  const r = await assigned(f);
  await assert.rejects(
    f.service.receive(
      f.users.WAREHOUSE_STAFF,
      key(),
      r.id,
      inspection(f, r, { barcode: f.products[2].barcodes[0].barcodeValue }),
    ),
    /Barcode/,
  );
  await f.service.receive(
    f.users.WAREHOUSE_STAFF,
    key(),
    r.id,
    inspection(f, r, {
      receivedQuantity: 4,
      acceptedQuantity: 4,
      final: false,
    }),
  );
  await assert.rejects(
    f.service.completeReceiving(f.users.WAREHOUSE_STAFF, key(), r.id),
    /All inspections/,
  );
  await f.service.receive(
    f.users.WAREHOUSE_STAFF,
    key(),
    r.id,
    inspection(f, r, {
      receivedQuantity: 8,
      acceptedQuantity: 6,
      damagedQuantity: 2,
      damageReason: "Crushed carton",
    }),
  );
  await assert.rejects(
    f.service.completeReceiving(f.users.WAREHOUSE_STAFF, key(), r.id),
    /All inspections/,
  );
  await assert.rejects(
    f.service.reviewDiscrepancy(
      f.users.OFFICE_STAFF,
      key(),
      r.items[0].id,
      true,
      "checked",
    ),
    /not permitted/,
  );
  await f.service.reviewDiscrepancy(
    f.users.SUPERVISOR,
    key(),
    r.items[0].id,
    true,
    "Inspected missing and damaged units",
  );
  await f.service.completeReceiving(f.users.WAREHOUSE_STAFF, key(), r.id);
  const view = await f.service.inventory(f.users.SELLER);
  const product = view.rows.find((p) => p.productId === f.products[0].id);
  assert.equal(product.available, 0);
  assert.equal(product.awaitingPutaway, 6);
  assert.equal(product.receivingDamaged, 2);
  assert.equal(
    await db.inventoryBalance.count({ where: { productId: f.products[0].id } }),
    0,
  );
});
test("missing zero quantity, excess approval rejection and invalid completion", async () => {
  const f = await fixture();
  const missing = await assigned(f);
  await f.service.receive(
    f.users.WAREHOUSE_STAFF,
    key(),
    missing.id,
    inspection(f, missing, { receivedQuantity: 0, acceptedQuantity: 0 }),
  );
  await f.service.reviewDiscrepancy(
    f.users.SUPERVISOR,
    key(),
    missing.items[0].id,
    true,
    "Nothing delivered",
  );
  assert.equal(
    (
      await f.service.completeReceiving(
        f.users.WAREHOUSE_STAFF,
        key(),
        missing.id,
      )
    ).status,
    "COMPLETED",
  );
  const excess = await assigned(f);
  await f.service.receive(
    f.users.WAREHOUSE_STAFF,
    key(),
    excess.id,
    inspection(f, excess, { receivedQuantity: 12, acceptedQuantity: 12 }),
  );
  await f.service.reviewDiscrepancy(
    f.users.SUPERVISOR,
    key(),
    excess.items[0].id,
    false,
    "Reject excess delivery",
  );
  await f.service.completeReceiving(f.users.WAREHOUSE_STAFF, key(), excess.id);
  const item = await db.goodsReceiptItem.findUnique({
    where: { id: excess.items[0].id },
  });
  assert.equal(item.acceptedQuantity, 0);
  assert.equal(item.rejectedQuantity, 12);
  await assert.rejects(
    f.service.completeReceiving(f.users.WAREHOUSE_STAFF, key(), excess.id),
    /already finalized/,
  );
});
test("lot and expiry requirements; expired and wrong batch cannot be accepted", async () => {
  const f = await fixture();
  const r = await assigned(f, { product: f.products[1] });
  const input = inspection(f, r);
  for (const changes of [
    { lotNumber: undefined },
    { expiryDate: undefined },
    { expiryDate: "2027-02-30" },
    { expiryDate: "2026-11-30" },
    { condition: "WRONG_BATCH" },
  ])
    await assert.rejects(
      f.service.receive(f.users.WAREHOUSE_STAFF, key(), r.id, {
        ...input,
        ...changes,
      }),
    );
  await f.service.receive(f.users.WAREHOUSE_STAFF, key(), r.id, {
    ...input,
    expiryDate: "2026-11-29",
    acceptedQuantity: 0,
    rejectedQuantity: 10,
  });
  await f.service.reviewDiscrepancy(
    f.users.SUPERVISOR,
    key(),
    r.items[0].id,
    true,
    "Rejected expired delivery",
  );
  await f.service.completeReceiving(f.users.WAREHOUSE_STAFF, key(), r.id);
  assert.equal(
    (await f.service.inventory(f.users.SELLER)).summary.available,
    0,
  );
});
test("partial and full putaway recognize stock exactly once with movements", async () => {
  const f = await fixture();
  const r = await staged(f);
  const first = await putaway(f, r, 4);
  const second = await putaway(f, r, 6, f.locations[1]);
  await assert.rejects(
    f.service.createPutaway(f.users.SUPERVISOR, key(), {
      receiptItemId: r.items[0].id,
      locationId: f.locations[0].id,
      assignedToId: f.users.WAREHOUSE_STAFF.userId,
      quantity: 1,
    }),
    /exceeds accepted/,
  );
  await first.complete();
  let record = await f.service.getReceipt(f.users.OFFICE_STAFF, r.id);
  assert.equal(record.status, "PUTAWAY_IN_PROGRESS");
  let product = (await f.service.inventory(f.users.SELLER)).rows.find(
    (p) => p.productId === f.products[0].id,
  );
  assert.equal(product.available, 4);
  assert.equal(product.awaitingPutaway, 6);
  await second.complete();
  record = await f.service.getReceipt(f.users.OFFICE_STAFF, r.id);
  assert.equal(record.status, "COMPLETED");
  product = (await f.service.inventory(f.users.SELLER)).rows.find(
    (p) => p.productId === f.products[0].id,
  );
  assert.equal(product.available, 10);
  assert.equal(product.awaitingPutaway, 0);
  assert.equal(product.lots.length, 2);
  assert.equal(
    await db.stockMovement.count({ where: { productId: f.products[0].id } }),
    3,
  );
  await assert.rejects(first.complete(), /already complete/);
});
test("putaway validates destination, capacity, quantity, lot, scan and assignee", async () => {
  const f = await fixture();
  const r = await staged(f);
  const other = await fixture();
  for (const locationId of [
    2147483647,
    other.locations[0].id,
    f.locations[2].id,
  ])
    await assert.rejects(
      f.service.createPutaway(f.users.SUPERVISOR, key(), {
        receiptItemId: r.items[0].id,
        locationId,
        assignedToId: f.users.WAREHOUSE_STAFF.userId,
        quantity: 10,
      }),
    );
  const task = await putaway(f, r);
  for (const change of [
    { quantity: 9 },
    { locationCode: "WRONG" },
    { productId: f.products[1].id },
    { lotId: 123 },
  ])
    await assert.rejects(
      f.service.completePutaway(f.users.WAREHOUSE_STAFF, key(), {
        ...task.input,
        ...change,
      }),
      /mismatch/,
    );
  await assert.rejects(
    f.service.completePutaway(other.users.WAREHOUSE_STAFF, key(), task.input),
    /assigned staff/,
  );
  await f.service.assignPutaway(
    f.users.SUPERVISOR,
    key(),
    task.task.id,
    other.users.WAREHOUSE_STAFF.userId,
  );
  await f.service.completePutaway(
    other.users.WAREHOUSE_STAFF,
    key(),
    task.input,
  );
});
test("concurrent duplicate and distinct completions cannot double-count untracked balances", async () => {
  const f = await fixture();
  const r = await staged(f);
  const a = await putaway(f, r, 5);
  const b = await putaway(f, r, 5);
  const k = key();
  await Promise.all([
    f.service.completePutaway(f.users.WAREHOUSE_STAFF, k, a.input),
    f.service.completePutaway(f.users.WAREHOUSE_STAFF, k, a.input),
    b.complete(),
  ]);
  const balances = await db.inventoryBalance.findMany({
    where: { productId: f.products[0].id },
  });
  assert.equal(balances.length, 1);
  assert.equal(balances[0].quantityOnHand, 10);
  assert.equal(
    await db.stockMovement.count({
      where: { productId: f.products[0].id, movementType: "PUTAWAY" },
    }),
    2,
  );
});
test("transfers and adjustments prevent negative stock, reserve capacity and roll back", async () => {
  const f = await fixture();
  const r = await staged(f);
  await (await putaway(f, r)).complete();
  const source = await db.inventoryBalance.findFirst({
    where: { productId: f.products[0].id },
  });
  const before = await db.stockMovement.count({
    where: { productId: f.products[0].id },
  });
  await assert.rejects(
    f.service.transfer(f.users.SUPERVISOR, key(), {
      balanceId: source.id,
      destinationId: f.locations[2].id,
      quantity: 5,
      reason: "Move",
    }),
    /capacity/,
  );
  const results = await Promise.allSettled([
    f.service.transfer(f.users.SUPERVISOR, key(), {
      balanceId: source.id,
      destinationId: f.locations[1].id,
      quantity: 7,
      reason: "Move",
    }),
    f.service.transfer(f.users.SUPERVISOR, key(), {
      balanceId: source.id,
      destinationId: f.locations[1].id,
      quantity: 7,
      reason: "Move",
    }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    (await db.inventoryBalance.findUnique({ where: { id: source.id } }))
      .quantityOnHand,
    3,
  );
  assert.equal(
    await db.stockMovement.count({ where: { productId: f.products[0].id } }),
    before + 1,
  );
  await f.service.adjust(f.users.SUPERVISOR, key(), {
    productId: f.products[0].id,
    locationId: f.locations[0].id,
    lotId: null,
    quantity: 2,
    direction: "OUT",
    reason: "Count correction",
  });
  await assert.rejects(
    f.service.adjust(f.users.OFFICE_STAFF, key(), {
      productId: f.products[0].id,
      locationId: f.locations[0].id,
      lotId: null,
      quantity: 1,
      direction: "IN",
      reason: "Not authorized",
    }),
    /not permitted/,
  );
  assert.equal(
    (await f.service.inventory(f.users.SELLER)).summary.available,
    8,
  );
});
test("SQL constraints reject unaudited balances, duplicate NULL lots and movement edits", async () => {
  const f = await fixture();
  const r = await staged(f);
  await (await putaway(f, r)).complete();
  const b = await db.inventoryBalance.findFirst({
    where: { productId: f.products[0].id },
  });
  await assert.rejects(
    db.inventoryBalance.update({
      where: { id: b.id },
      data: { quantityOnHand: 11 },
    }),
  );
  await assert.rejects(
    db.inventoryBalance.update({
      where: { id: b.id },
      data: { quantityOnHand: -1 },
    }),
  );
  await assert.rejects(
    db.inventoryBalance.create({
      data: {
        productId: b.productId,
        locationId: b.locationId,
        quantityOnHand: 0,
      },
    }),
  );
  const m = await db.stockMovement.findFirst({
    where: { productId: b.productId },
  });
  await assert.rejects(
    db.stockMovement.update({ where: { id: m.id }, data: { quantity: 99 } }),
  );
  await assert.rejects(db.stockMovement.delete({ where: { id: m.id } }));
  assert.equal(
    (await db.inventoryBalance.findUnique({ where: { id: b.id } }))
      .quantityOnHand,
    10,
  );
});
test("expiry-aware stock, low-stock, filters, pagination and seller scope", async () => {
  const f = await fixture();
  const r = await staged(f, { product: f.products[1] });
  await (await putaway(f, r)).complete();
  let stock = await f.service.inventory(f.users.SELLER, {
    warningDays: 90,
    pageSize: 1,
  });
  assert.equal(stock.total, 2);
  assert.equal(stock.rows.length, 1);
  assert.equal(stock.summary.nearExpiryProducts, 1);
  stock = await f.service.inventory(f.users.SELLER, {
    search: f.products[1].barcodes[0].barcodeValue,
    locationId: f.locations[0].id,
  });
  assert.equal(stock.total, 1);
  assert.equal(stock.rows[0].awaitingPutaway, null);
  f.setNow("2026-12-31T17:00:00Z"); // 1 Jan Bangkok: printed expiry day is blocked.
  stock = await f.service.inventory(f.users.SELLER, {
    expiryStatus: "EXPIRED",
  });
  assert.equal(stock.rows[0].onHand, 10);
  assert.equal(stock.rows[0].available, 0);
  await assert.rejects(
    f.service.inventory(f.users.SELLER, { ownerId: f.foreign.id }),
    /not authorized/,
  );
  await assert.rejects(
    new Stage3Service(db).inventory(f.users.SELLER),
    /not configured/,
  );
  await assert.rejects(
    f.service.inventory(f.users.WAREHOUSE_STAFF),
    /assigned tasks/,
  );
  assert.equal(
    (await f.service.movements(f.users.SELLER, { productId: f.products[2].id }))
      .total,
    0,
  );
});
test("unauthenticated identities, wrong roles, inactive staff and foreign receipts denied", async () => {
  const f = await fixture();
  const other = await fixture();
  const r = await assigned(f);
  await assert.rejects(
    f.service.getReceipt(f.users.SELLER, (await receipt(other)).id),
    /not found/,
  );
  await assert.rejects(
    f.service.resolveBarcode(
      other.users.WAREHOUSE_STAFF,
      r.id,
      f.products[0].barcodes[0].barcodeValue,
    ),
    /not found/,
  );
  await assert.rejects(
    f.service.listReceipts({ userId: -1 }),
    /identity required/,
  );
  await assert.rejects(
    f.service.receive(f.users.OFFICE_STAFF, key(), r.id, inspection(f, r)),
    /not permitted/,
  );
  await db.user.update({
    where: { id: f.users.WAREHOUSE_STAFF.userId },
    data: { status: "INACTIVE" },
  });
  await assert.rejects(
    f.service.receive(f.users.WAREHOUSE_STAFF, key(), r.id, inspection(f, r)),
    /Active account/,
  );
});
test("atomic import rejects invalid rows and duplicates without partial persistence", async () => {
  const f = await fixture();
  const referenceNo = key();
  const good = {
    ownerId: f.owner.id,
    warehouseId: f.warehouse.id,
    referenceNo,
    items: [{ sku: "SKU-0", expectedQuantity: 2 }],
  };
  await assert.rejects(
    f.service.importReceipts(f.users.OFFICE_STAFF, key(), [
      good,
      {
        ...good,
        referenceNo: key(),
        items: [{ sku: "UNKNOWN", expectedQuantity: 2 }],
      },
    ]),
    /Record 2/,
  );
  assert.equal(await db.goodsReceipt.count({ where: { referenceNo } }), 0);
  const k = key();
  const result = await f.service.importReceipts(f.users.OFFICE_STAFF, k, [
    good,
  ]);
  assert.equal(result.count, 1);
  assert.deepEqual(
    await f.service.importReceipts(f.users.OFFICE_STAFF, k, [good]),
    result,
  );
  await assert.rejects(
    f.service.importReceipts(f.users.OFFICE_STAFF, key(), [good]),
    /already exists/,
  );
});
