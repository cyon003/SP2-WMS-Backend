import assert from "node:assert/strict";
import { test } from "node:test";
import { db, ok, call, key, fixture, assign, inspection, task, completion,
  ownerA, ownerB, tokens, AuthService, createApp } from "./warehouse-fixture.mjs";

const f = await fixture({tracked:true});
const product = f.product.id;
const api = "/inventory";
const transfers = api+"/transfers";
const get = (path,role="SELLER_A",status=200) => ok(api+path,"GET",undefined,role,status);
await assign(f);
const item = await ok('/receipts/'+f.receipt.id+'/inspect',"POST",
  inspection(f,{lotNumber:key(),expiryDate:"2099-04-02",damagedQuantity:1,rejectedQuantity:1,acceptedQuantity:8,damageReason:"Broken"}),
  "WAREHOUSE_STAFF");
await ok('/receipt-items/'+item.id+'/review',"POST",{approve:true,reason:"Confirmed"},"SUPERVISOR");
await ok('/receipts/'+f.receipt.id+'/complete',"POST",{},"SUPERVISOR");
const summary = () => get('/summary?productId='+product);
const destinationId = f.locations[1].id;
const move = (quantity,extra={}) => ({balanceId:source.id,destinationId,quantity,reason:"Relocate",...extra});
const send = (body, status=200, role="SUPERVISOR", requestKey=key()) =>
  ok(transfers,"POST",body,role,status,{key:requestKey});
let source;

test("staged and damaged stock stay out of availability through partial putaway",async()=>{
  const before=await summary();
  assert.deepEqual([before.awaitingPutaway,before.available,before.receivingDamaged,before.receivingRejected],[8,0,1,1]);
  const t=await task(f,6);
  const body={...completion(f,t),lotId:item.lotId};
  const retry={key:key()};
  for(let i=0;i<2;i++) await ok('/putaway-tasks/'+t.id+'/complete',"POST",body,"WAREHOUSE_STAFF",200,retry);
  const after=await summary();
  assert.deepEqual([after.awaitingPutaway,after.available,after.onHand],[2,6,6]);
  source=await db.inventoryBalance.findFirstOrThrow({where:{productId:product}});
  // Represent an existing reservation on the isolated fixture only.
  await db.inventoryBalance.update({where:{id:source.id},data:{quantityAllocated:2}});
});
test("product, owner, barcode, warehouse, zone, bin and lot scopes agree",async()=>{
  for(const suffix of ['/products/'+product,'?sku='+f.product.sku,'?barcode='+f.product.sku,
    '?ownerId='+ownerA.id+'&warehouseId='+f.wh.id,'?zoneId='+f.zone.id,'?locationId='+source.locationId,'?lotId='+item.lotId]){
    const r=await get(suffix);
    assert.equal(r.total,1);
    assert.deepEqual([r.summary.onHand,r.summary.allocated,r.summary.available],[6,2,4]);
  }
  assert.equal((await get('/'+source.id)).available,4);
  const lot=await get('/lots/'+item.lotId);
  assert.equal(lot.locations[0].id,source.id);
  assert.equal((await get('/lots?batch='+lot.lotNumber+'&expiryFrom=2099-04-02&expiryTo=2099-04-02')).total,1);
  assert.equal((await get('?productId='+product+'&expiryTo=2020-01-01')).total,0);
});
test("history includes receiving without a bin and uses chronological range filters",async()=>{
  const r=await get('/movements?warehouseId='+f.wh.id+'&direction=asc&from=2000-01-01&to=2099-01-01');
  assert.deepEqual(r.rows.map(m=>m.movementType),["RECEIVING","PUTAWAY"]);
  assert.equal(r.rows[0].referenceId,item.id);
  assert.equal((await get('/movements?productId='+product+'&pageSize=1&page=2')).rows[0].id,r.rows[0].id);
  assert.equal((await get('/movements?productId='+product+'&to=2000-01-01')).total,0);
  await get('/movements/'+r.rows[0].id,"SELLER_B",404);
  for(const method of ["POST","PATCH","DELETE"]) assert.equal((await call(api+'/movements/'+r.rows[0].id,{method})).status,404);
});
test("seller, authentication and permission boundaries cover all resources",async()=>{
  for(const path of ['','/lots','/movements','/summary','/transfers']){
    await get(path,null,401);
    await get(path,"WAREHOUSE_STAFF",403);
    await get(path+'?ownerId='+ownerA.id,"SELLER_B",403);
  }
  await get('/'+source.id,"SELLER_B",404);
  await get('/lots/'+item.lotId,"SELLER_B",404);
  assert.equal((await get('/movements?productId='+product,"SELLER_B")).total,0);
  for(const role of ["SELLER_A","SELLER_B","OFFICE_STAFF","WAREHOUSE_STAFF"]) await send(move(1),403,role);
});
test("invalid filters, mass assignment, reservation and location violations fail",async()=>{
  for(const q of ['?page=0','?pageSize=101','?unknown=x','?expiryFrom=2026-02-30','/lots?sort=name','/movements?from=2026-12-31&to=2026-01-01','/transfers?movementType=PUTAWAY'])
    await get(q,"ADMIN",422);
  await send(move(5),409);
  await send(move(1,{balanceId:2147483647}),404);
  const other=await fixture();
  for(const data of [move(-1),move(0),move(1,{destinationId:source.locationId}),move(1,{destinationId:other.locations[0].id}),
    move(1,{destinationId:2147483647}),move(1,{ownerId:ownerB.id}),move(1,{lotId:null})]) await send(data,422);
  for(const [model,id] of [["warehouse",f.wh.id],["warehouseZone",f.zone.id],["storageLocation",source.locationId],["storageLocation",destinationId],["product",product]]) {
    await db[model].update({where:{id},data:{active:false}});
    try { await send(move(1),422); } finally { await db[model].update({where:{id},data:{active:true}}); }
  }
});
test("audit failure rolls back both balances and movement",async()=>{
  const failing=db.$extends({query:{auditLog:{async create(){throw Error("audit outage");}}}});
  const server=createApp(undefined,new AuthService(failing)).listen(0,"127.0.0.1");
  await new Promise(resolve=>server.once("listening",resolve));
  try {
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/inventory/transfers',{method:"POST",
      headers:{Authorization:"Bearer "+tokens.ADMIN,"Content-Type":"application/json","Idempotency-Key":key()},body:JSON.stringify(move(1))});
    assert.equal(r.status,500);
    assert.equal((await get('/'+source.id)).onHand,6);
    assert.equal((await get('/transfers?productId='+product)).total,0);
    assert.equal(await db.inventoryBalance.count({where:{productId:product}}),1);
  } finally {await new Promise(resolve=>server.close(resolve));}
});
test("retries and concurrent transfers conserve lot stock and protect reservations",async()=>{
  const k=key();
  const [a,b]=await Promise.all([1,2].map(()=>send(move(2),200,"SUPERVISOR",k)));
  assert.equal(a.id,b.id);
  assert.equal(a.lotId,item.lotId);
  await send(move(1),409,"SUPERVISOR",k);
  const race=await Promise.all([1,2].map(()=>call(transfers,{method:"POST",role:"ADMIN",body:move(2)})));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const totals=await summary();
  assert.deepEqual([totals.onHand,totals.available,totals.allocated],[6,4,2]);
  assert.equal((await get('/'+source.id)).onHand,2);
  assert.equal((await get('/'+a.id)).onHand,4);
  const history=await get('/transfers?productId='+product);
  assert.equal(history.total,2);
  assert.equal((await get('/movements/'+history.rows[0].id)).referenceId,source.id);
});
test("grouped stock, lot pagination and expiry windows retain seller scope",async()=>{
  for(const groupBy of ["product","seller","warehouse","location"]){
    const r=await get('/summary?productId='+product+'&groupBy='+groupBy);
    assert.equal(r.totalGroups,groupBy==="location"?2:1);
    assert.equal(r.groups.reduce((n,g)=>n+g.available,0),4);
  }
  const old=await db.inventoryLot.create({data:{productId:product,lotNumber:key(),expiryDate:new Date("2000-01-01")}});
  assert.equal((await get('/lots?productId='+product+'&expiryStatus=EXPIRED')).rows[0].id,old.id);
  assert.equal((await get('/lots?productId='+product+'&pageSize=1&page=2')).total,2);
  await get('/summary?groupBy=unknown',"ADMIN",422);
});

test("staging holds stock without availability and quarantine blocks ordinary transfers",async()=>{
  const change = locationType => db.storageLocation.update({where:{id:destinationId},data:{locationType}});
  const bin = () => get('/products/'+product).then(r=>r.rows[0].lots.find(l=>l.locationId===destinationId));
  await change("STAGING");
  const staged = await bin();
  assert.equal(staged.locationType,"STAGING");
  assert.deepEqual([staged.onHand,staged.available],[4,0]);
  const reverse = {balanceId:staged.balanceId,destinationId:source.locationId,quantity:1,reason:"Return"};
  await send(reverse);
  await change("QUARANTINE");
  await send(reverse,422);
  await send(move(1),422);
  assert.equal((await bin()).available,0);
  assert.equal((await summary()).onHand,6);
  await change("STORAGE");
  assert.equal((await summary()).available,4);
});
