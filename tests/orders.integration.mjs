import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { db, fixture, ready, task, completion, assign, inspection, ok, call, key, ownerA, ownerB, tokens, createApp, AuthService } from "./warehouse-fixture.mjs";

// warehouse-fixture validates the isolated URL before loading the app.
for(let i=0;i<2;i++) execFileSync(process.execPath,["scripts/grant-orders.mjs","--apply"],{env:process.env});
const body=(f,quantity=4)=>({ownerId:ownerA.id,orderNumber:key(),items:[{productId:f.product.id,quantity}]});
const create=(f,n)=>ok("/orders","POST",body(f,n),"OFFICE_STAFF",201);
const post=(o,path,data,status=200,k=key())=>ok("/orders/"+o.id+"/"+path,"POST",data,"SUPERVISOR",status,{key:k});
const allocate=(o,f,status,k)=>post(o,"allocate",{warehouseId:f.wh.id},status,k);
const cancel=(o,status,k)=>post(o,"cancel",{reason:"Customer request"},status,k);
const get=(o,path="",role="SUPERVISOR",status=200)=>ok("/orders/"+o.id+path,"GET",undefined,role,status);
const stock=async f=>(await ok("/inventory/summary?productId="+f.product.id));
async function stored(){
  const f=await fixture();
  await ready(f);
  for(const [index,n] of [3,7].entries()){
    const t=await task(f,n,index);
    await ok("/putaway-tasks/"+t.id+"/complete","POST",completion(f,t,index),"WAREHOUSE_STAFF");
  }
  return f;
}
test("multiple products, draft updates, scoped search, duplicate and invalid inputs",async()=>{
  const f=await fixture(), g=await fixture();
  const input=body(f);
  input.items.push(...body(g).items);
  const o=await ok("/orders","POST",input,"OFFICE_STAFF",201);
  assert.equal(o.orderItems.length,2);
  await ok("/orders","POST",input,"OFFICE_STAFF",409);
  for(const change of [{ownerId:ownerB.id},{ownerId:2147483647},{status:"ALLOCATED"},{items:[]},
    {items:[input.items[0],input.items[0]]},{items:[{productId:f.product.id,quantity:-1}]}])
    await ok("/orders","POST",{...body(f),...change},"OFFICE_STAFF",422);
  await ok("/orders/"+o.id,"PATCH",{items:body(f,2).items});
  assert.equal((await get(o)).orderItems.find(i=>i.productId===f.product.id).quantity,2);
  assert.equal((await ok("/orders?search="+o.orderNumber+"&sku="+g.product.sku+"&pageSize=1")).total,1);
  await ok("/orders?pageSize=101","GET",undefined,"ADMIN",422);
  await post(o,"prepare",{},409);
  await cancel(o);
  await ok("/orders/"+o.id,"PATCH",{items:input.items},"OFFICE_STAFF",409);
});
test("seller and permission boundaries include detail, history, availability and allocation",async()=>{
  const f=await fixture(),o=await create(f);
  await ok("/orders","GET",undefined,null,401);
  await ok("/orders","GET",undefined,"WAREHOUSE_STAFF",403);
  await get(o,"","SELLER_A");
  for(const path of ["","/history","/allocations"]) await get(o,path,"SELLER_B",404);
  await get(o,"/availability?warehouseId="+f.wh.id,"SELLER_A",403);
  assert.equal((await ok("/orders?search="+o.orderNumber,"GET",undefined,"SELLER_B")).total,0);
  for(const role of ["SELLER_A","SELLER_B","OFFICE_STAFF","WAREHOUSE_STAFF"])
    await ok("/orders/"+o.id+"/allocate","POST",{warehouseId:f.wh.id},role,403);
  await ok("/orders","POST",body(f),"SELLER_A",403);
});
test("multi-bin reservation, idempotency, release and retained history",async()=>{
  const f=await stored(),o=await create(f,8),k=key();
  const q={warehouseId:f.wh.id};
  assert.equal((await get(o,"/availability?warehouseId="+f.wh.id)).sufficient,true);
  await Promise.all([allocate(o,f,200,k),allocate(o,f,200,k)]);
  await allocate(o,f,409);
  const a=await get(o,"/allocations");
  assert.equal(a.length,2);
  assert.equal(a.reduce((n,x)=>n+x.allocatedQuantity,0),8);
  assert.equal((await ok("/orders?warehouseId="+q.warehouseId+"&allocationStatus=ALLOCATED")).total,1);
  const s=await stock(f);
  assert.deepEqual([s.onHand,s.allocated,s.available],[10,8,2]);
  const c=key();
  await cancel(o,200,c);
  await cancel(o,200,c);
  await cancel(o,409);
  assert.equal((await stock(f)).available,10);
  assert((await get(o,"/allocations")).every(x=>x.status==="RELEASED"));
  assert.equal((await get(o,"/history")).length,3);
  assert.equal((await get(o,"/history","SELLER_A"))[2].newValues,undefined);
});
test("concurrent orders cannot oversell or double deduct",async()=>{
  const f=await stored(),a=await create(f,7),b=await create(f,7);
  const result=await Promise.all([a,b].map(o=>call("/orders/"+o.id+"/allocate",{role:"ADMIN",method:"POST",body:{warehouseId:f.wh.id}})));
  assert.deepEqual(result.map(r=>r.status).sort(),[200,409]);
  assert.equal((await stock(f)).available,3);
});
test("ready handoff protects reservations and blocks later edits or cancellation",async()=>{
  const f=await stored(),o=await create(f);
  await allocate(o,f);
  assert.equal((await post(o,"prepare",{})).status,"READY_FOR_PICKING");
  await cancel(o,409);
  await post(o,"prepare",{},409);
  assert.equal((await stock(f)).allocated,4);
  assert.equal(await db.pickTask.count({where:{orderId:o.id}}),0);
});
test("wrong warehouse, inactive zone and picking activity block unsafe transitions",async()=>{
  const f=await stored(),other=await fixture(),o=await create(f);
  await allocate(o,other,409);
  await db.warehouseZone.update({where:{id:f.zone.id},data:{active:false}});
  await allocate(o,f,409);
  await db.warehouseZone.update({where:{id:f.zone.id},data:{active:true}});
  await allocate(o,f);
  await db.pickTask.create({data:{orderId:o.id}});
  await cancel(o,409);
  await post(o,"prepare",{},409);
});
test("staging, damage and expired lots are excluded",async()=>{
  const f=await fixture({tracked:true});
  await assign(f);
  const i=await ok("/receipts/"+f.receipt.id+"/inspect","POST",inspection(f,{acceptedQuantity:8,damagedQuantity:2,damageReason:"Broken",lotNumber:key(),expiryDate:"2099-12-31"}),"WAREHOUSE_STAFF");
  await ok("/receipt-items/"+i.id+"/review","POST",{approve:true,reason:"Verified"},"SUPERVISOR");
  await ok("/receipts/"+f.receipt.id+"/complete","POST",{},"SUPERVISOR");
  const o=await create(f,8);
  await allocate(o,f,409);
  const t=await task(f,8);
  await ok("/putaway-tasks/"+t.id+"/complete","POST",{...completion(f,t),lotId:i.lotId},"WAREHOUSE_STAFF");
  await allocate(await create(f,9),f,409);
  await db.inventoryLot.update({where:{id:i.lotId},data:{expiryDate:new Date("2001-01-01")}});
  await allocate(o,f,409);
  assert.equal((await stock(f)).allocated,0);
});
test("failed audit rolls back reservations, status and retry key",async()=>{
  const f=await stored(),o=await create(f),k=key();
  const failing=db.$extends({query:{auditLog:{async create(){throw Error("simulated failure");}}}});
  const server=createApp(undefined,new AuthService(failing)).listen(0,"127.0.0.1");
  await new Promise(r=>server.once("listening",r));
  try{
    const r=await fetch("http://127.0.0.1:"+server.address().port+"/api/orders/"+o.id+"/allocate",{method:"POST",headers:{
      Authorization:"Bearer "+tokens.ADMIN,"Content-Type":"application/json","Idempotency-Key":k},body:JSON.stringify({warehouseId:f.wh.id})});
    assert.equal(r.status,500);
    assert.equal((await stock(f)).allocated,0);
    assert.equal((await get(o)).status,"PENDING");
    assert.equal((await get(o,"/allocations")).length,0);
    assert.equal(await db.inventoryRequest.count({where:{key:k}}),0);
  }finally{await new Promise(r=>server.close(r));}
});

test("holding areas preserve physical stock but cannot supply orders or normal putaway", async () => {
  const f = await fixture();
  await ready(f);
  const t = await task(f);
  const complete = status => ok("/putaway-tasks/"+t.id+"/complete","POST",completion(f,t),"WAREHOUSE_STAFF",status);
  const setType = locationType => db.storageLocation.update({where:{id:f.locations[0].id},data:{locationType}});
  for (const type of ["STAGING", "QUARANTINE"]) {
    await setType(type);
    await complete(422);
    assert.equal((await stock(f)).onHand,0);
  }
  await setType("STORAGE");
  await complete(200);
  const o = await create(f);
  for (const type of ["STAGING", "QUARANTINE"]) {
    await setType(type);
    const summary = await stock(f);
    assert.deepEqual([summary.onHand,summary.available],[10,0]);
    await allocate(o,f,409);
  }
  await setType("STORAGE");
  await allocate(o,f,200);
});
