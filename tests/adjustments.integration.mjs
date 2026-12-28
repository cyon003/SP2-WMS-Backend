import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { db, fixture, task, completion, assign, inspection, ok, call, key, ownerA,
  createApp, AuthService, tokens, users } from "./warehouse-fixture.mjs";

const api = "/inventory/adjustments", admin = "ADMIN", supervisor = "SUPERVISOR";
const sync = (...flags) => execFileSync(process.execPath, ["scripts/grant-orders.mjs", ...flags]);
const permissions = () => db.rolePermission.findMany({ orderBy: [{roleId:"asc"},{permissionId:"asc"}] });
const userLinks = () => db.userRole.findMany({ orderBy: [{userId:"asc"},{roleId:"asc"}] });
const before = await permissions(), links = await userLinks();
sync("--adjustments");
assert.deepEqual(await permissions(), before);
sync("--adjustments","--apply");
const after = await permissions();
sync("--adjustments","--apply");
assert.deepEqual(await permissions(), after);
assert.deepEqual(await userLinks(), links);
for (const a of before) assert(after.some(b => b.roleId === a.roleId && b.permissionId === a.permissionId));
sync("--apply"); // grant order allocation only in the guarded fixture

async function stored() {
  const f = await fixture({ tracked: true });
  await assign(f);
  const item = await ok("/receipts/" + f.receipt.id + "/inspect", "POST",
    inspection(f, { lotNumber: key(), expiryDate: "2099-01-01" }), "WAREHOUSE_STAFF");
  await ok("/receipts/" + f.receipt.id + "/complete", "POST", {}, "WAREHOUSE_STAFF");
  const t = await task(f);
  await ok("/putaway-tasks/" + t.id + "/complete", "POST", { ...completion(f,t), lotId: item.lotId }, "WAREHOUSE_STAFF");
  const balance = await db.inventoryBalance.findFirstOrThrow({ where: { productId: f.product.id } });
  return { ...f, balanceId: balance.id, lotId: item.lotId };
}
const balance = f => db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balanceId } });
const data = f => ({ balanceId: f.balanceId, quantity: 2, direction: "IN", reason: "Cycle recount", remarks: "Shelf check" });
const request = (f, patch = {}, status = 201, k = key()) => ok(api,"POST",{...data(f),...patch},admin,status,{ key:k });
const path = r => api + "/" + r.id;
const review = r => ({ revision: r.revision, reason: "Independent recount" });
const decide = (r, action = "approve", status = 200, role = supervisor, k = key()) =>
  ok(path(r) + "/" + action, "POST", review(r), role, status, { key:k });
const approve = r => call(path(r) + "/approve", { method:"POST", body:review(r), role:supervisor });
const get = r => ok(path(r),"GET",undefined,admin);
const movements = r => db.stockMovement.findMany({ where:{referenceType:"approval_requests", referenceId:r.id} });

test("pending, replay, edits, independent approval, exact lot, history and ledger", async () => {
  const f = await stored(), k = key(), r = await request(f,{},201,k);
  assert.deepEqual(await request(f,{},201,k), r);
  await request(f,{quantity:3},409,k);
  await request(f,{},409);
  assert.equal((await balance(f)).quantityOnHand,10);
  assert.equal(r.status,"PENDING");
  const list = await ok(api+"?status=PENDING&balanceId="+f.balanceId+"&search=recount&pageSize=1","GET",undefined,supervisor);
  assert.equal(list.rows[0].id,r.id);
  const body = { revision:r.revision, quantity:4 };
  await ok(path(r),"PATCH",body,supervisor,403);
  const edited = await ok(path(r),"PATCH",body,admin);
  await decide(r,"approve",409);
  await decide(edited,"approve",403,admin);
  const retry = key(), result = await decide(edited,"approve",200,supervisor,retry);
  assert.deepEqual(await decide(edited,"approve",200,supervisor,retry),result);
  assert.equal(result.status,"APPROVED");
  assert.equal(result.reviewedById,users.SUPERVISOR.id);
  await decide(edited,"approve",409);
  await ok(path(r),"PATCH",body,admin,409);
  assert.equal((await balance(f)).quantityOnHand,14);
  const lot = await ok("/inventory/lots/"+f.lotId,"GET",undefined,"SELLER_A");
  assert.equal(lot.onHand,14);
  assert.equal(lot.expiryDate.slice(0,10),"2099-01-01");
  const [m] = await movements(r);
  assert.deepEqual([m.id,m.lotId,m.movementType,m.quantity],[result.decision.movementId,f.lotId,"ADJUSTMENT_IN",4]);
  assert.deepEqual((await get(r)).history.map(e=>e.actionType),["ADJUSTMENT_REQUESTED","ADJUSTMENT_EDITED","ADJUSTMENT_APPROVED"]);
});

test("rejection and cancellation preserve request and leave balances and ledger unchanged", async () => {
  const f = await stored(), start = await balance(f);
  const r = await request(f);
  await decide(r,"reject",403,admin);
  const rejected = await decide(r,"reject");
  assert.equal(rejected.adjustment.reason,data(f).reason);
  assert.equal(rejected.decision.reason,review(r).reason);
  assert.equal(rejected.status,"REJECTED");
  await decide(r,"approve",409);
  const other = await request(f);
  await decide(other,"cancel",403);
  assert.equal((await decide(other,"cancel",200,admin)).status,"CANCELLED");
  await decide(other,"reject",409);
  assert.deepEqual(await balance(f),start);
  assert.deepEqual([...(await movements(r)),...(await movements(other))],[]);
});

test("authentication, role boundaries, seller isolation and invalid relationships", async () => {
  const f = await stored(), r = await request(f);
  for (const role of [null,"SELLER_A","SELLER_B","WAREHOUSE_STAFF","OFFICE_STAFF"]) {
    for (const url of [api,path(r)]) assert.equal((await call(url,{role})).status,role?403:401);
    assert.equal((await call(api,{role,method:"POST",body:data(f)})).status,role?403:401);
    assert.equal((await call(path(r)+"/approve",{role,method:"POST",body:review(r)})).status,role?403:401);
  }
  for (const name of ["lotId","locationId","warehouseId","productId","ownerId"]) await request(f,{[name]:1},422);
  await request(f,{balanceId:2147483647},404);
  await ok(api+"?pageSize=101","GET",undefined,admin,422);
  for (const [model,id] of [["warehouse",f.wh.id],["warehouseZone",f.zone.id],["storageLocation",f.locations[0].id],["product",f.product.id]]) {
    await db[model].update({where:{id},data:{active:false}});
    await decide(r,"approve",422);
    await db[model].update({where:{id},data:{active:true}});
  }
  await db.inventoryLot.update({where:{id:f.lotId},data:{expiryDate:new Date("2000-01-01")}});
  await decide(r,"approve",409);
  assert.equal((await get(r)).status,"PENDING");
  assert.equal((await balance(f)).quantityOnHand,10);
});

test("simultaneous submissions and reviews produce one decrease", async () => {
  const f = await stored();
  await request(f,{direction:"OUT",quantity:11},409);
  await request(f,{quantity:991},409);
  const inputs = await Promise.all([1,2].map(()=>call(api,{method:"POST",body:{...data(f),direction:"OUT"}})));
  assert.deepEqual(inputs.map(i=>i.status).sort(),[201,409]);
  const r = inputs.find(i=>i.status===201).body;
  assert.deepEqual((await Promise.all([approve(r),approve(r)])).map(i=>i.status).sort(),[200,409]);
  assert.equal((await balance(f)).quantityOnHand,8);
  assert.deepEqual((await movements(r)).map(m=>m.movementType),["ADJUSTMENT_OUT"]);
});

async function allocation(f) {
  const o = await ok("/orders","POST",{ownerId:ownerA.id,orderNumber:key(),items:[{productId:f.product.id,quantity:8}]},"OFFICE_STAFF",201);
  return () => call("/orders/"+o.id+"/allocate",{role:supervisor,method:"POST",body:{warehouseId:f.wh.id}});
}
test("reservations created during review remain protected",async()=>{
  const f = await stored(), r = await request(f,{direction:"OUT",quantity:5});
  assert.equal((await (await allocation(f))()).status,200);
  await decide(r,"approve",409);
  const b = await balance(f);
  assert.deepEqual([b.quantityOnHand,b.quantityAllocated],[10,8]);
  assert.equal((await get(r)).status,"PENDING");
});
for (const kind of ["allocation","transfer"]) test("decrease competes with "+kind,async()=>{
  const f = await stored(), r = await request(f,{direction:"OUT",quantity:6});
  const other = kind==="allocation" ? await allocation(f) : () => call("/inventory/transfers",{
    role:supervisor,method:"POST",body:{balanceId:f.balanceId,destinationId:f.locations[1].id,quantity:8,reason:"Move"}});
  const [a,b] = await Promise.all([approve(r),other()]);
  assert.deepEqual([a.status,b.status].sort(),[200,409]);
  const current = await balance(f);
  assert(current.quantityOnHand >= current.quantityAllocated);
  assert.equal(current.quantityOnHand,a.status===200?4:kind==="transfer"?2:10);
  assert.equal((await movements(r)).length,a.status===200?1:0);
});

test("final audit failure rolls back approval, stock, movement and key",async()=>{
  const f = await stored(), r = await request(f), k = key();
  const failing = db.$extends({ query:{auditLog:{async create({args,query}){
    if(args.data.actionType==="ADJUSTMENT_APPROVED") throw Error("isolated audit failure");
    return query(args);
  }}}});
  const server = createApp(undefined,new AuthService(failing)).listen(0,"127.0.0.1");
  await new Promise(resolve=>server.once("listening",resolve));
  try {
    const response = await fetch("http://127.0.0.1:"+server.address().port+"/api"+path(r)+"/approve",{
      method:"POST",headers:{Authorization:"Bearer "+tokens.SUPERVISOR,"Content-Type":"application/json","Idempotency-Key":k},
      body:JSON.stringify(review(r))});
    assert.equal(response.status,500);
    assert.equal((await get(r)).status,"PENDING");
    assert.equal((await balance(f)).quantityOnHand,10);
    assert.equal((await movements(r)).length,0);
    assert.equal(await db.inventoryRequest.count({where:{key:k}}),0);
    await decide(r,"approve",200,supervisor,k);
  } finally { await new Promise(resolve=>server.close(resolve)); }
});

test("changed count needs a fresh revision and private notes stay off seller ledger", async () => {
  const f = await stored(), r = await request(f);
  await ok("/inventory/transfers","POST",{balanceId:f.balanceId,destinationId:f.locations[1].id,
    quantity:1,reason:"Move"},supervisor);
  const stale = await decide(r,"approve",409);
  assert.match(JSON.stringify(stale),/STALE_BALANCE/);
  const changed = await ok(path(r),"PATCH",{revision:r.revision,reason:"Private recount note"},admin);
  assert.equal(changed.adjustment.onHand,9);
  await decide(changed,"approve");
  const ledger = "/inventory/movements?lotId="+f.lotId+"&movementType=ADJUSTMENT_IN";
  const mine = await ok(ledger,"GET",undefined,"SELLER_A");
  assert.equal(mine.total,1);
  assert.doesNotMatch(JSON.stringify(mine),/Private recount note|Shelf check/);
  assert.equal((await ok(ledger,"GET",undefined,"SELLER_B")).total,0);
});

test("concurrent approval and rejection cannot both close the same request", async () => {
  const f = await stored(), r = await request(f);
  const [a,b] = await Promise.all([approve(r),call(path(r)+"/reject",{method:"POST",role:supervisor,body:review(r)})]);
  assert.deepEqual([a.status,b.status].sort(),[200,409]);
  assert.equal((await balance(f)).quantityOnHand,a.status===200?12:10);
  assert.equal((await movements(r)).length,a.status===200?1:0);
  assert.equal((await get(r)).history.length,2);
});
