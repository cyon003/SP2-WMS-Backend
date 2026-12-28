import assert from "node:assert/strict";
import { test } from "node:test";
import { expiryState, shelfDays, outboundDateEligible } from "../dist/stage3/validation.js";
import { db, fixture, ok, key, users, ownerA, call } from "./warehouse-fixture.mjs";

const worker = "WAREHOUSE_STAFF", manager = "SUPERVISOR";
const staff = { assignedToId: users[worker].id };
const post = (path, body = {}, status = 200, role = manager) => ok(path, "POST", body, role, status);
const get = (path, role = "SELLER_A", status = 200) => ok("/inventory" + path, "GET", undefined, role, status);
const order = (f, quantity) => post("/orders", { ownerId: ownerA.id, orderNumber: key(),
  items: [{ productId: f.product.id, quantity }] }, 201, "OFFICE_STAFF");

async function store(f, expiryDate, bin = 0) {
  const { sku, id: productId } = f.product;
  const r = await post("/receipts", { ownerId: ownerA.id, warehouseId: f.wh.id,
    referenceNo: key(), items: [{ sku, expectedQuantity: 3 }] }, 201, "OFFICE_STAFF");
  const url = "/receipts/" + r.id, itemId = r.items[0].id, location = f.locations[bin];
  await post(url + "/assign", staff);
  const { lotId } = await post(url + "/inspect", { itemId, sku, lotNumber: key(), expiryDate,
    receivedQuantity: 3, acceptedQuantity: 3, damagedQuantity: 0, rejectedQuantity: 0 }, 200, worker);
  await post(url + "/complete", {}, 200, worker);
  const task = await post("/putaway-tasks", { receiptItemId: itemId, quantity: 3,
    locationId: location.id, ...staff }, 201);
  await post("/putaway-tasks/" + task.id + "/complete", { productId, sku, lotId,
    quantity: 3, locationCode: location.locationCode }, 200, worker);
  return db.inventoryBalance.findFirstOrThrow({ where: { productId, lotId } });
}

// Simulate time passing on isolated fixtures only.
const dateOf = (b, date) => db.inventoryLot.update({ where: { id: b.lotId },
  data: { expiryDate: date && new Date(date) } });

test("Bangkok midnight, equality and inclusive warning windows", () => {
  const now = new Date("2026-12-31T17:00:00Z"), day = new Date("2027-01-01");
  assert.equal(expiryState(day, new Date(+now - 1)), "NEAR");
  assert.equal(expiryState(day, now), "EXPIRED");
  for (const n of [7, 30, 90]) {
    const end = new Date(+day + n * 86400000);
    assert.equal(shelfDays(end, now), n);
    assert.equal(expiryState(end, now, n), "NEAR");
    assert.equal(expiryState(new Date(+end + 86400000), now, n), "NORMAL");
  }
  assert.equal(outboundDateEligible(null, false, now), true);
  assert.equal(outboundDateEligible(null, true, now), false);
});

test("FEFO splits ties by balance ID, skips expired stock and respects reservations", async () => {
  const f = await fixture({ tracked: true });
  await store(f, "2099-12-01");
  const first = await store(f, "2099-02-01", 1), next = await store(f, "2099-02-01");
  const old = await store(f, "2099-01-01");
  await dateOf(old, "2000-01-01");
  const { id } = await order(f, 5), dest = { warehouseId: f.wh.id };
  const path = "/orders/" + id;
  const preview = await ok(path + "/availability?warehouseId=" + f.wh.id, "GET", undefined, manager);
  assert.deepEqual(preview.items[0].allocations.map(a => [a.balanceId, a.allocatedQuantity]), [[first.id,3],[next.id,2]]);
  await post(path + "/allocate", dest);
  await post("/orders/" + (await order(f, 5)).id + "/allocate", dest, 409);
  const q = "?productId=" + f.product.id;
  const s = await get("/expiry/summary" + q + "&groupBy=warehouse");
  assert.deepEqual([s.onHand, s.allocated, s.available], [12,5,4]);
  assert.equal(s.groups[0].byExpiry.EXPIRED, 3);
  assert.equal((await get("/expiry" + q + "&expiryStatus=EXPIRED")).rows[0].lots[0].lotId, old.lotId);
  assert.equal((await get("/expiry" + q, "SELLER_B")).total, 0);
  assert.equal((await get("/expiry/summary" + q, "SELLER_B")).onHand, 0);
  await get("/expiry", worker, 403);
  await get("/expiry?warningDays=31", manager, 422);
  assert.equal((await call("/inventory/expiry", { role: null })).status, 401);
});

test("missing mandatory dates remain visible but unavailable", async () => {
  const f = await fixture({ tracked: true });
  const b = await store(f, "2099-01-01");
  await dateOf(b, null);
  const q = "?lotId=" + b.lotId + "&expiryStatus=MISSING";
  assert.equal((await get("/lots" + q)).rows[0].available, 0);
  assert.equal((await get("/expiry/summary" + q)).byExpiry.MISSING, 3);
  await post("/orders/" + (await order(f, 1)).id + "/allocate", { warehouseId: f.wh.id }, 409);
});

for (const phase of ["pick", "pack"]) test("expiry before " + phase + " blocks scans without releasing stock", async () => {
  const f = await fixture({ tracked: true }), b = await store(f, "2099-01-01");
  const { id: orderId } = await order(f, 3), url = "/orders/" + orderId;
  await post(url + "/allocate", { warehouseId: f.wh.id });
  await post(url + "/prepare");
  const p = "/picking/tasks/" + (await post("/picking/tasks", { orderId }, 201)).id;
  await post(p + "/assign", staff);
  await post(p + "/start", {}, 200, worker);
  const item = (await ok(p, "GET", undefined, worker)).pickTaskItems[0];
  let path = p, scan = { itemId: item.id, sku: f.product.sku, quantity: 3,
    locationCode: f.locations[0].locationCode, lotNumber: item.allocation.balance.lot.lotNumber };
  if (phase === "pack") {
    await post(p + "/confirm", scan, 200, worker);
    await post(p + "/complete", {}, 200, worker);
    const session = await post("/packing/sessions", { orderId, ...staff }, 201);
    path = "/packing/sessions/" + session.id;
    scan = { itemId: session.packingItems[0].id, sku: f.product.sku, quantity: 3 };
  }
  await dateOf(b, "2000-01-01");
  const error = await post(path + "/confirm", scan, 409, worker);
  assert.match(JSON.stringify(error), /EXPIRY_BLOCKED/);
  const lot = await get("/lots/" + b.lotId);
  assert.deepEqual([lot.onHand, lot.allocated, lot.available], [3,3,0]);
});

test("competing allocations cannot reuse the earliest batch", async () => {
  const f = await fixture({ tracked: true });
  const late = await store(f, "2099-02-01"), early = await store(f, "2099-01-01");
  const orders = [await order(f, 4), await order(f, 4)];
  const results = await Promise.all(orders.map(o => call("/orders/" + o.id + "/allocate",
    { role: manager, method: "POST", body: { warehouseId: f.wh.id } })));
  assert.deepEqual(results.map(r => r.status).sort(), [200,409]);
  for (const [b, reserved] of [[early,3],[late,1]]) {
    const lot = await get("/lots/" + b.lotId);
    assert.deepEqual([lot.onHand, lot.allocated], [3,reserved]);
  }
});
