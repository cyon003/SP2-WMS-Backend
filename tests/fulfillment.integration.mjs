import assert from "node:assert/strict";
import {test} from "node:test";
import {execFileSync} from "node:child_process";
import {db,fixture,ready,task,completion,ok,call,key,ownerA,users,tokens,createApp,AuthService} from "./warehouse-fixture.mjs";
const grants=async()=>({
  users:await db.userRole.findMany({orderBy:[{userId:"asc"},{roleId:"asc"}]}),
  links:await db.rolePermission.findMany({orderBy:[{roleId:"asc"},{permissionId:"asc"}]}),
});
const before=await grants();
for(const flags of [[],["--fulfillment"]])
  execFileSync(process.execPath,["scripts/grant-orders.mjs",...flags,"--apply"],{env:process.env});
test("grant preview and repeat application preserve existing role links",async()=>{
  const applied=await grants();
  assert.deepEqual(applied.users,before.users);
  for(const link of before.links)assert(applied.links.some(l=>l.roleId===link.roleId && l.permissionId===link.permissionId));
  for(const flags of [[],["--fulfillment"],["--apply"],["--fulfillment","--apply"]])
    execFileSync(process.execPath,["scripts/grant-orders.mjs",...flags]);
  assert.deepEqual(await grants(),applied);
  assert.throws(()=>execFileSync(process.execPath,["scripts/grant-orders.mjs","--fulfilment","--apply"],{stdio:"pipe"}));
});
const P="/picking/tasks", S="/packing/sessions", W="WAREHOUSE_STAFF", M="SUPERVISOR";
const staff={assignedToId:users[W].id};
const post=(path,body={},status=200,role=W,k=key())=>ok(path,"POST",body,role,status,{key:k});
const get=(path,role=W,status=200)=>ok(path,"GET",undefined,role,status);
async function setup(){
  const f=await fixture();
  await ready(f);
  for(const [bin,n] of [3,7].entries()){
    const t=await task(f,n,bin);
    await post("/putaway-tasks/"+t.id+"/complete",completion(f,t,bin));
  }
  const o=await post("/orders",{ownerId:ownerA.id,orderNumber:key(),items:[{productId:f.product.id,quantity:8}]},201,"OFFICE_STAFF");
  const orderId=o.id,order="/orders/"+orderId;
  await post(P,{orderId},409,M);
  await post(order+"/allocate",{warehouseId:f.wh.id},200,M);
  await post(order+"/prepare",{},200,M);
  const p=await post(P,{orderId},201,M);
  const path=P+"/"+p.id;
  await post(path+"/assign",staff,200,M);
  return {f,orderId,order,path};
}
const scan=i=>({itemId:i.id,locationCode:i.location.locationCode,barcode:i.orderItem.product.sku,quantity:i.requiredQuantity});
async function picked(){
  const x=await setup();
  const p=await post(x.path+"/start");
  for(const i of p.pickTaskItems)await post(x.path+"/confirm",scan(i));
  await post(x.path+"/complete");
  return x;
}
test("RBAC, seller isolation, assigned reads, duplicate generation and stage gates",async()=>{
  const {path,orderId,order}=await setup();
  await get(P,null,401);
  for(const role of ["SELLER_A","OFFICE_STAFF"])await get(P,role,403);
  await get(path,"WAREHOUSE_OTHER",404);
  await post(path+"/start",{},403,"WAREHOUSE_OTHER");
  await get(order+"/parcels","SELLER_B",404);
  await post(P,{orderId},409,M);
  await post(S,{orderId,...staff},409,M);
  await post(path+"/complete",{},409);
  assert.equal((await get(P+"?orderId="+orderId)).total,1);
  assert.equal((await get(path)).pickTaskItems.length,2);
  await get(P+"?pageSize=101",W,422);
});
test("retry versus repeated scans, bad scans, shortage review and concurrency",async()=>{
  const {path}=await setup();
  const p=await post(path+"/start");
  const i=p.pickTaskItems[0],url=path+"/confirm",body={...scan(i),quantity:1};
  for(const change of [{quantity:0},{barcode:"BAD"},{locationCode:"BAD"},{lotNumber:"BAD"},{actor:1}])
    await post(url,{...body,...change},422);
  const k=key();
  await Promise.all([post(url,body,200,W,k),post(url,body,200,W,k)]);
  await post(url,body);
  assert.equal((await get(path)).pickTaskItems.find(a=>a.id===i.id).pickedQuantity,2);
  await post(path+"/shortage",{itemId:i.id,reason:"Missing units"});
  await post(path+"/complete",{},409);
  await post(path+"/review",{reason:"Count again"},403);
  await post(path+"/review",{reason:"Count again"},200,M);
  await post(path+"/complete",{},409);
  const race=await Promise.all([1,2].map(()=>call(url,{method:"POST",role:W,body:{...body,quantity:i.requiredQuantity-2}})));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert((await get(path)).history.some(h=>h.actionType==="PICK_SHORTAGE"));
});
test("verified packing, split parcels, concurrent completion and unchanged reservations",async()=>{
  const {orderId,path,order,f}=await picked();
  await post(path+"/complete",{},409);
  const s=await post(S,{orderId,...staff},201,M),url=S+"/"+s.id;
  await post(S,{orderId,...staff},409,M);
  await get(url,"WAREHOUSE_OTHER",404);
  const i=s.packingItems[0],body={itemId:i.id,quantity:8,sku:f.product.sku};
  const parcel=n=>({actualWeight:1.25,contents:[{orderItemId:i.orderItemId,quantity:n}]});
  const finish={parcels:[parcel(3),parcel(5)]};
  await post(url+"/complete",finish,409);
  await post(url+"/confirm",{...body,sku:"BAD"},422);
  await post(url+"/confirm",{...body,quantity:9},409);
  await post(url+"/confirm",body,403,"WAREHOUSE_OTHER");
  const k=key();
  await Promise.all([post(url+"/confirm",body,200,W,k),post(url+"/confirm",body,200,W,k)]);
  await post(url+"/confirm",body,409);
  await post(url+"/complete",{parcels:[parcel(7)]},409);
  const r=await Promise.all([1,2].map(()=>call(url+"/complete",{method:"POST",role:W,body:finish})));
  assert.deepEqual(r.map(x=>x.status).sort(),[200,409]);
  const result=await get(order+"/parcels","SELLER_A");
  assert.equal(result.status,"READY_FOR_SHIPPING");
  assert.deepEqual(result.parcels.map(x=>x.contents[0].quantity).sort(),[3,5]);
  assert(result.parcels.every(x=>x.trackingNumber===null));
  const stock=await get("/inventory/summary?productId="+f.product.id,M);
  assert.deepEqual([stock.onHand,stock.allocated,stock.available],[10,8,2]);
  assert.equal(await db.stockMovement.count({where:{productId:f.product.id}}),3);
  assert((await get(order+"/allocations",M)).every(a=>a.status==="ALLOCATED"));
  await post(order+"/cancel",{reason:"Late"},409,M);
  await get(order+"/parcels","SELLER_B",404);
  const parcelId=result.parcels[0].id;
  await db.auditLog.create({data:{actionType:"PARCEL_PREPARED",tableName:"parcels",recordId:parcelId,newValues:result.parcels[0].contents}});
  await get(order+"/parcels",M,409);
});
test("a parcel audit failure rolls back the entire close",async()=>{
  const {orderId,order,f}=await picked();
  const s=await post(S,{orderId,...staff},201,M),i=s.packingItems[0];
  await post(S+"/"+s.id+"/confirm",{itemId:i.id,quantity:8,barcode:f.product.sku});
  const failing=db.$extends({query:{auditLog:{async create({args,query}){
    if(args.data.actionType==="PACK_COMPLETED")throw Error("audit outage");
    return query(args);
  }}}});
  const server=createApp(undefined,new AuthService(failing)).listen(0,"127.0.0.1");
  await new Promise(r=>server.once("listening",r));
  try{
    const response=await fetch("http://127.0.0.1:"+server.address().port+"/api"+S+"/"+s.id+"/complete",{method:"POST",
      headers:{Authorization:"Bearer "+tokens[W],"Content-Type":"application/json","Idempotency-Key":key()},
      body:JSON.stringify({parcels:[{contents:[{orderItemId:i.orderItemId,quantity:8}]}]})});
    assert.equal(response.status,500);
    assert.equal((await get(order,M)).status,"PACKING");
    assert.equal(await db.parcel.count({where:{packingId:s.id}}),0);
    assert.equal((await get(S+"/"+s.id)).status,"IN_PROGRESS");
  }finally{await new Promise(r=>server.close(r));}
});
test("two lots in one bin and a second product require independent scans and exact contents",async()=>{
  const f=await fixture({tracked:true});
  const second=await fixture();
  const lines=[f.product,f.product,second.product];
  for(const [index,product] of lines.entries()){
    const r=index===0?f.receipt:await post("/receipts",{ownerId:ownerA.id,warehouseId:f.wh.id,
      referenceNo:key(),items:[{sku:product.sku,expectedQuantity:3}]},201,"OFFICE_STAFF");
    const item=r.items[0],url="/receipts/"+r.id;
    await post(url+"/assign",staff,200,M);
    const checked=await post(url+"/inspect",{itemId:item.id,sku:product.sku,
      receivedQuantity:item.expectedQuantity,acceptedQuantity:item.expectedQuantity,damagedQuantity:0,rejectedQuantity:0,
      ...(index<2?{lotNumber:key(),expiryDate:"2099-01-01"}:{})});
    await post(url+"/complete");
    const t=await post("/putaway-tasks",{receiptItemId:item.id,quantity:3,locationId:f.locations[0].id,...staff},201,M);
    await post("/putaway-tasks/"+t.id+"/complete",{productId:product.id,lotId:checked.lotId,sku:product.sku,
      quantity:3,locationCode:f.locations[0].locationCode});
  }
  const o=await post("/orders",{ownerId:ownerA.id,orderNumber:key(),items:[
    {productId:f.product.id,quantity:6},{productId:second.product.id,quantity:3}]},201,"OFFICE_STAFF");
  const order="/orders/"+o.id;
  await post(order+"/allocate",{warehouseId:f.wh.id},200,M);
  await post(order+"/prepare",{},200,M);
  const t=await post(P,{orderId:o.id},201,M),path=P+"/"+t.id;
  await post(path+"/assign",staff,200,M);
  await post(path+"/start");
  const picks=(await get(path)).pickTaskItems;
  assert.equal(picks.length,3);
  assert.equal(new Set(picks.map(i=>i.allocation.id)).size,3);
  for(const i of picks){
    const lotNumber=i.allocation.balance.lot?.lotNumber;
    await post(path+"/confirm",{...scan(i),lotNumber:"unrelated"},422);
    await post(path+"/confirm",{...scan(i),lotNumber});
  }
  await post(path+"/complete");
  const s=await post(S,{orderId:o.id,...staff},201,M);
  const contents=[];
  for(const i of s.packingItems){
    const q={itemId:i.id,quantity:i.orderItem.quantity,barcode:i.orderItem.product.sku};
    await post(S+"/"+s.id+"/confirm",{...q,barcode:"foreign"},422);
    await post(S+"/"+s.id+"/confirm",q);
    contents.push({orderItemId:i.orderItemId,quantity:q.quantity});
  }
  await post(S+"/"+s.id+"/complete",{parcels:[{contents}]});
  assert.deepEqual((await get(order+"/parcels",M)).parcels[0].contents,contents);
});

test("duplicate pick mappings block both retrieval and confirmation",async()=>{
  const {path}=await setup();
  const task=await post(path+"/start");
  const event=await db.auditLog.findFirstOrThrow({where:{tableName:"pick_tasks",recordId:task.id,actionType:"PICK_CREATED"}});
  await db.auditLog.create({data:{tableName:event.tableName,recordId:event.recordId,actionType:event.actionType,newValues:event.newValues}});
  await get(path,W,409);
  await post(path+"/confirm",scan(task.pickTaskItems[0]),409);
});
test("concurrent session creation and foreign packing lines cannot corrupt contents",async()=>{
  const a=await picked(),b=await picked();
  const responses=await Promise.all([1,2].map(()=>call(S,{method:"POST",role:M,body:{orderId:a.orderId,...staff}})));
  assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);
  const session=responses.find(r=>r.status===201).body;
  const other=await post(S,{orderId:b.orderId,...staff},201,M);
  const url=S+"/"+session.id;
  const line=session.packingItems[0],foreign=other.packingItems[0];
  await post(url+"/confirm",{itemId:foreign.id,sku:b.f.product.sku,quantity:8},422);
  await post(url+"/confirm",{itemId:line.id,sku:a.f.product.sku,quantity:8});
  await post(url+"/complete",{parcels:[{contents:[{orderItemId:foreign.orderItemId,quantity:8}]}]},409);
  assert.equal((await get(url)).parcels.length,0);
});

test("picking and packing recheck the reserved location type",async()=>{
  const x=await setup();
  const change=locationType=>db.storageLocation.update({where:{id:x.f.locations[0].id},data:{locationType}});
  await change("STAGING");
  await post(x.path+"/start",{},409);
  await change("STORAGE");
  const p=await post(x.path+"/start");
  for(const i of p.pickTaskItems) await post(x.path+"/confirm",scan(i));
  await post(x.path+"/complete");
  await change("QUARANTINE");
  await post(S,{orderId:x.orderId,...staff},409,M);
  await change("STORAGE");
  await post(S,{orderId:x.orderId,...staff},201,M);
});
