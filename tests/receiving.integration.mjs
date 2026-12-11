import assert from "node:assert/strict";
import { test, after } from "node:test";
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

test("real HTTP receipt creation, strict fields, inactive masters and duplicate references", async () => {
  const f = await fixture();
  await ok("/receipts", "POST", f.input, "OFFICE_STAFF", 409);
  for (const input of [ { ...f.input, referenceNo: key(), ownerId: ownerB.id },
    { ...f.input, referenceNo: key(), warehouseId: 2147483647 },
    { ...f.input, referenceNo: key(), items: [{ sku: f.product.sku, expectedQuantity: -1 }] },
    { ...f.input, actor: { userId: users.ADMIN.id } },
  ]) await ok("/receipts", "POST", input, "OFFICE_STAFF", 422);
  for (const [model, id] of [["product", f.product.id], ["warehouse", f.wh.id], ["productOwner", ownerA.id]]) {
    await db[model].update({ where: { id }, data: { active: false } });
    try { await ok("/receipts", "POST", { ...f.input, referenceNo: key() }, "OFFICE_STAFF", 422); }
    finally { await db[model].update({ where: { id }, data: { active: true } }); }
  }
});
test("receipt search, pagination, sorting, seller isolation and assigned task scope", async () => {
  const f = await fixture();
  const result = await ok(`/receipts?search=${f.product.sku}&warehouseId=${f.wh.id}&sort=referenceNo&direction=asc&pageSize=1`);
  assert.equal(result.total, 1); assert.equal(result.pageSize, 1); assert.equal(result.rows[0].progress.expected, 10);
  await ok(`/receipts/${f.receipt.id}`, "GET", undefined, "SELLER_A");
  await ok(`/receipts/${f.receipt.id}`, "GET", undefined, "SELLER_B", 404);
  await ok(`/receipts?ownerId=${ownerA.id}`, "GET", undefined, "SELLER_B", 403);
  await ok(`/receipts/${f.receipt.id}`, "GET", undefined, "WAREHOUSE_STAFF", 404);
  await assign(f);
  assert.equal((await ok(`/receipts?warehouseId=${f.wh.id}`, "GET", undefined, "WAREHOUSE_STAFF")).total, 1);
  await ok(`/receipts/${f.receipt.id}`, "GET", undefined, "WAREHOUSE_OTHER", 404);
  for (const query of ["page=0", "pageSize=101", "sort=passwordHash", "status=BOGUS", "ownerId=1&ownerId=2", "unknown=1"])
    await ok(`/receipts?${query}`, "GET", undefined, "OFFICE_STAFF", 422);
});
test("authentication, permission and CSRF enforcement preserve existing role policy", async () => {
  for (const path of ["/receipts", "/putaway-tasks", "/receipts/1", "/putaway-tasks/1"])
    await ok(path, "GET", undefined, null, 401);
  const f = await fixture();
  for (const role of ["SELLER_A", "WAREHOUSE_STAFF", "SUPERVISOR", "ADMIN"])
    await ok("/receipts", "POST", { ...f.input, referenceNo: key() }, role, 403);
  await ok("/putaway-tasks", "GET", undefined, "SELLER_A", 403);
  await ok(`/receipts/${f.receipt.id}/assign`, "POST", { assignedToId: users.WAREHOUSE_STAFF.id }, "OFFICE_STAFF", 403);
  await ok("/receipts", "POST", { ...f.input, referenceNo: key() }, "OFFICE_STAFF", 403, { headers: { Origin: "https://untrusted.example" } });
});
test("draft updates and cancellation preserve receipt history and block completed edits", async () => {
  const f = await fixture({ draft: true });
  await ok(`/receipts/${f.receipt.id}`, "PATCH", { ...f.input, notes: "Reviewed", draft: false });
  await ok(`/receipts/${f.receipt.id}`, "PATCH", f.input, "OFFICE_STAFF", 409);
  await ok(`/receipts/${f.receipt.id}/cancel`, "POST", {});
  assert.equal((await ok(`/receipts/${f.receipt.id}`)).status, "CANCELLED");
  await ok(`/receipts/${f.receipt.id}/assign`, "POST", { assignedToId: users.WAREHOUSE_STAFF.id }, "SUPERVISOR", 409);
  assert(await db.auditLog.count({ where: { recordId: f.receipt.id, actionType: "RECEIPT_CANCELLED" } }));
});
test("cumulative partial receiving, SKU/barcode lookup, quantity and identity validation", async () => {
  const f = await fixture(); await assign(f);
  for (const query of [`sku=${f.product.sku}`, `barcode=${f.product.sku}`])
    assert.equal((await ok(`/receipts/${f.receipt.id}/product-lookup?${query}`, "GET", undefined, "WAREHOUSE_STAFF")).id, f.product.id);
  await ok(`/receipts/${f.receipt.id}/product-lookup?sku=${f.product.sku}`, "GET", undefined, "SELLER_B", 404);
  await ok(`/receipts/${f.receipt.id}/receive`, "POST", inspection(f, { receivedQuantity: 4, acceptedQuantity: 4 }), "WAREHOUSE_STAFF");
  assert.equal(await stock(f), 0);
  for (const override of [{ receivedQuantity: 3, acceptedQuantity: 3 }, { receivedQuantity: 10, acceptedQuantity: 9 }, { barcode: "wrong" }, { barcode: undefined }, { sku: f.product.sku }, { final: true }])
    await ok(`/receipts/${f.receipt.id}/receive`, "POST", inspection(f, override), "WAREHOUSE_STAFF", override.receivedQuantity === 3 ? 409 : 422);
  await ok(`/receipts/${f.receipt.id}/inspect`, "POST", inspection(f, { barcode: undefined, sku: f.product.sku }), "WAREHOUSE_STAFF");
  await ok(`/receipts/${f.receipt.id}/inspect`, "POST", inspection(f), "WAREHOUSE_STAFF", 409);
  await ok(`/receipts/${f.receipt.id}/cancel`, "POST", {}, "OFFICE_STAFF", 409);
});
test("damaged and rejected quantities require review and never enter sellable inventory", async () => {
  const f = await fixture(); await assign(f);
  const input = inspection(f, { acceptedQuantity: 7, damagedQuantity: 2, rejectedQuantity: 1 });
  await ok(`/receipts/${f.receipt.id}/inspect`, "POST", input, "WAREHOUSE_STAFF", 422);
  await ok(`/receipts/${f.receipt.id}/inspect`, "POST", { ...input, damageReason: "Crushed carton" }, "WAREHOUSE_STAFF");
  await ok(`/receipts/${f.receipt.id}/complete`, "POST", {}, "WAREHOUSE_STAFF", 409);
  await ok(`/receipt-items/${f.item.id}/review`, "POST", { approve: true, reason: "Count verified" }, "SUPERVISOR");
  await ok(`/receipts/${f.receipt.id}/complete`, "POST", {}, "WAREHOUSE_STAFF");
  assert.equal(await stock(f), 0);
  await ok("/putaway-tasks", "POST", { receiptItemId: f.item.id, locationId: f.locations[0].id, assignedToId: users.WAREHOUSE_STAFF.id, quantity: 8 }, "SUPERVISOR", 409);
  const t = await task(f, 7);
  await ok(`/putaway-tasks/${t.id}/complete`, "POST", completion(f, t), "WAREHOUSE_STAFF");
  assert.equal(await stock(f), 7);
});
test("short and excess receiving require explicit supervisor decisions", async () => {
  for (const received of [5, 12]) {
    const f = await fixture(); await assign(f);
    await ok(`/receipts/${f.receipt.id}/inspect`, "POST", inspection(f, { receivedQuantity: received, acceptedQuantity: received }), "WAREHOUSE_STAFF");
    await ok(`/receipts/${f.receipt.id}/complete`, "POST", {}, "SUPERVISOR", 409);
    await ok(`/receipt-items/${f.item.id}/review`, "POST", { approve: false, reason: "Do not accept discrepancy" }, "SUPERVISOR");
    await ok(`/receipts/${f.receipt.id}/complete`, "POST", {}, "SUPERVISOR");
    assert.equal((await ok(`/receipts/${f.receipt.id}`)).status, "COMPLETED"); assert.equal(await stock(f), 0);
  }
});
test("batch and expiry validation rejects invalid or expired accepted stock", async () => {
  const f = await fixture({ tracked: true }); await assign(f);
  for (const extra of [{}, { lotNumber: "BATCH", expiryDate: "2030-02-30" }, { lotNumber: "BATCH", expiryDate: "2000-01-01" }])
    await ok(`/receipts/${f.receipt.id}/inspect`, "POST", inspection(f, extra), "WAREHOUSE_STAFF", 422);
  await ok(`/receipts/${f.receipt.id}/inspect`, "POST", inspection(f, { lotNumber: "BATCH", expiryDate: "2099-12-31" }), "WAREHOUSE_STAFF");
  const detail = await ok(`/receipts/${f.receipt.id}`); assert.equal(detail.items[0].lot.expiryDate.slice(0,10), "2099-12-31");
});
test("partial putaway across locations increases stock only after each task and reports remaining", async () => {
  const f = await fixture(); await ready(f); const a = await task(f, 4), b = await task(f, 6, 1);
  assert.equal(await stock(f), 0);
  await ok(`/putaway-tasks/${a.id}/complete`, "POST", completion(f, a), "WAREHOUSE_STAFF");
  let detail = await ok(`/receipts/${f.receipt.id}`); assert.equal(detail.progress.awaitingPutaway, 6); assert.equal(detail.status, "PUTAWAY_IN_PROGRESS");
  await ok(`/putaway-tasks/${b.id}/complete`, "POST", completion(f, b, 1), "WAREHOUSE_STAFF");
  detail = await ok(`/receipts/${f.receipt.id}`); assert.equal(detail.progress.awaitingPutaway, 0); assert.equal(detail.status, "COMPLETED");
  assert.equal(await stock(f), 10);
  assert.equal(await db.stockMovement.count({ where: { productId: f.product.id, movementType: "PUTAWAY" } }), 2);
});
test("putaway details, filtering and reassignment remain limited to the assigned staff", async () => {
  const f = await fixture(); await ready(f); const t = await task(f);
  await ok(`/putaway-tasks/${t.id}`, "GET", undefined, "WAREHOUSE_STAFF");
  await ok(`/putaway-tasks/${t.id}`, "GET", undefined, "WAREHOUSE_OTHER", 404);
  assert.equal((await ok(`/putaway-tasks?receiptId=${f.receipt.id}&status=ASSIGNED`, "GET", undefined, "WAREHOUSE_OTHER")).total, 0);
  await ok(`/putaway-tasks/${t.id}/assign`, "POST", { assignedToId: users.WAREHOUSE_OTHER.id }, "SUPERVISOR");
  await ok(`/putaway-tasks/${t.id}/complete`, "POST", completion(f, t), "WAREHOUSE_STAFF", 403);
  await ok(`/putaway-tasks/${t.id}/complete`, "POST", completion(f, t), "WAREHOUSE_OTHER");
  await ok(`/putaway-tasks/${t.id}/assign`, "POST", { assignedToId: users.WAREHOUSE_STAFF.id }, "SUPERVISOR", 409);
});
test("inactive destinations and mismatched scans cannot change stock", async () => {
  const f = await fixture(); await ready(f); const t = await task(f);
  for (const override of [{ quantity: 11 }, { locationCode: "wrong" }, { sku: "wrong" }, { productId: 2147483647 }, { taskId: t.id }])
    await ok(`/putaway-tasks/${t.id}/complete`, "POST", { ...completion(f,t), ...override }, "WAREHOUSE_STAFF", 422);
  for (const [model,id] of [["storageLocation",f.locations[0].id],["warehouseZone",f.zone.id],["warehouse",f.wh.id],["product",f.product.id]]) {
    await db[model].update({ where: { id }, data: { active: false } });
    try { await ok(`/putaway-tasks/${t.id}/complete`, "POST", completion(f,t), "WAREHOUSE_STAFF", 422); assert.equal(await stock(f),0); }
    finally { await db[model].update({ where: { id }, data: { active: true } }); }
  }
});
test("idempotency keys bind actor, operation and payload; concurrent retries increase stock once", async () => {
  const f = await fixture(); const k = key();
  const input = { ...f.input, referenceNo: key() };
  const results = await Promise.all([1,2].map(()=>ok("/receipts","POST",input,"OFFICE_STAFF",201,{key:k})));
  assert.equal(results[0].id, results[1].id);
  await ok("/receipts","POST",{...input,referenceNo:key()},"OFFICE_STAFF",409,{key:k});
  await ok("/receipts","POST",input,"OFFICE_STAFF",422,{key:""});
  await ready(f); const t = await task(f); const completionKey = key();
  const completed = await Promise.all([1,2,3].map(()=>ok(`/putaway-tasks/${t.id}/complete`,"POST",completion(f,t),"WAREHOUSE_STAFF",200,{key:completionKey})));
  assert.equal(completed[0].id,completed[2].id);
  await ok(`/putaway-tasks/${t.id}/complete`,"POST",completion(f,t),"WAREHOUSE_STAFF",409);
  assert.equal(await stock(f),10);
  assert.equal(await db.stockMovement.count({where:{productId:f.product.id,movementType:"PUTAWAY"}}),1);
});

test("failed audit rolls back putaway balance, movement, task and idempotency result atomically", async () => {
  const f = await fixture(); await ready(f); const t = await task(f); const k = key();
  const failing = db.$extends({ query: { auditLog: { async create({ args, query }) {
    if (args.data.actionType === "PUTAWAY_COMPLETED" && args.data.recordId === t.id)
      throw new Error("isolated simulated audit outage");
    return query(args);
  } } } });
  const failingServer = createApp({ checkDatabase: async () => [], checkAI: async () => ({}) }, new AuthService(failing)).listen(0, "127.0.0.1");
  await new Promise(r => failingServer.once("listening", r));
  try {
    const response = await fetch(`http://127.0.0.1:${failingServer.address().port}/api/putaway-tasks/${t.id}/complete`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens.WAREHOUSE_STAFF}`, "Idempotency-Key": k },
      body: JSON.stringify(completion(f,t)),
    });
    assert.equal(response.status,500); assert(!JSON.stringify(await response.json()).includes("outage"));
    assert.equal(await stock(f),0);
    assert.equal((await db.putawayTask.findUnique({where:{id:t.id}})).status,"ASSIGNED");
    assert.equal(await db.stockMovement.count({where:{productId:f.product.id,movementType:"PUTAWAY"}}),0);
    assert.equal(await db.inventoryRequest.count({where:{key:k}}),0);
  } finally { await new Promise(r => failingServer.close(r)); }
  await ok(`/putaway-tasks/${t.id}/complete`,"POST",completion(f,t),"WAREHOUSE_STAFF",200,{key:k});
  assert.equal(await stock(f),10);
});
test("distinct concurrent tasks share one balance and cannot reserve beyond accepted stock", async () => {
  const f=await fixture(); await ready(f);
  const a=await task(f,4), b=await task(f,6);
  await ok("/putaway-tasks","POST",{receiptItemId:f.item.id,locationId:f.locations[0].id,assignedToId:users.WAREHOUSE_STAFF.id,quantity:1},"SUPERVISOR",409);
  await Promise.all([a,b].map(t=>ok(`/putaway-tasks/${t.id}/complete`,"POST",completion(f,t),"WAREHOUSE_STAFF")));
  assert.equal(await stock(f),10);
  assert.equal(await db.inventoryBalance.count({where:{productId:f.product.id,locationId:f.locations[0].id,lotId:null}}),1);
});
test("inspection retries are idempotent and finalized snapshots cannot be processed twice", async () => {
  const f=await fixture(); await assign(f); const k=key();
  const r=await Promise.all([1,2].map(()=>ok(`/receipts/${f.receipt.id}/inspect`,"POST",inspection(f),"WAREHOUSE_STAFF",200,{key:k})));
  assert.equal(r[0].id,r[1].id);
  assert.equal(await db.auditLog.count({where:{actionType:"RECEIVING_INSPECTED",recordId:f.item.id}}),1);
  await ok(`/receipts/${f.receipt.id}/inspect`,"POST",inspection(f,{acceptedQuantity:9,rejectedQuantity:1}),"WAREHOUSE_STAFF",409,{key:k});
  await ok(`/receipts/${f.receipt.id}/complete`,"POST",{},"WAREHOUSE_STAFF");
  await ok(`/receipts/${f.receipt.id}/complete`,"POST",{},"WAREHOUSE_STAFF",409);
  assert.equal(await db.stockMovement.count({where:{productId:f.product.id,movementType:"RECEIVING"}}),1);
});
test("foreign warehouse, inactive assignee and lifecycle changes block new warehouse work", async () => {
  const f=await fixture(); await assign(f);
  await db.warehouse.update({where:{id:f.wh.id},data:{active:false}});
  try { await ok(`/receipts/${f.receipt.id}/inspect`,"POST",inspection(f),"WAREHOUSE_STAFF",422); }
  finally { await db.warehouse.update({where:{id:f.wh.id},data:{active:true}}); }
  await ok(`/receipts/${f.receipt.id}/inspect`,"POST",inspection(f),"WAREHOUSE_STAFF");
  await ok(`/receipts/${f.receipt.id}/complete`,"POST",{},"WAREHOUSE_STAFF");
  const other=await fixture();
  const input={receiptItemId:f.item.id,locationId:other.locations[0].id,assignedToId:users.WAREHOUSE_STAFF.id,quantity:10};
  await ok("/putaway-tasks","POST",input,"SUPERVISOR",422);
  await ok("/putaway-tasks","POST",{...input,locationId:f.locations[0].id,assignedToId:users.OFFICE_STAFF.id},"SUPERVISOR",403);
  await db.user.update({where:{id:users.WAREHOUSE_OTHER.id},data:{status:"INACTIVE"}});
  try { await ok("/putaway-tasks","POST",{...input,locationId:f.locations[0].id,assignedToId:users.WAREHOUSE_OTHER.id},"SUPERVISOR",401); }
  finally { await db.user.update({where:{id:users.WAREHOUSE_OTHER.id},data:{status:"ACTIVE"}}); }
  assert.equal(await stock(f),0);
});

test("Android HTTP login supports assigned task reads; revoked sessions cannot read or replay", async () => {
  const f=await fixture(); await assign(f);
  const login=await fetch(base+"/auth/login",{method:"POST",headers:{"Content-Type":"application/json","X-SiamHub-Client":"android"},
    body:JSON.stringify({email:users.WAREHOUSE_STAFF.email,password})});
  assert.equal(login.status,200); const session=await login.json();
  const headers={Authorization:`Bearer ${session.accessToken}`, "X-SiamHub-Client":"android", "Content-Type":"application/json", "Idempotency-Key":key()};
  assert.equal((await fetch(base+`/receipts/${f.receipt.id}`,{headers})).status,200);
  const receiveRequest={method:"POST",headers,body:JSON.stringify(inspection(f))};
  assert.equal((await fetch(base+`/receipts/${f.receipt.id}/receive`,receiveRequest)).status,200);
  assert.equal((await fetch(base+"/auth/logout",{method:"POST",headers})).status,200);
  assert.equal((await fetch(base+`/receipts/${f.receipt.id}`,{headers})).status,401);
  assert.equal((await fetch(base+`/receipts/${f.receipt.id}/receive`,receiveRequest)).status,401);
});
