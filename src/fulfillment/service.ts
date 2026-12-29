import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";
import { OrderService } from "../orders/service.js";
import type { Actor } from "../stage3/service.js";
import { id, positiveQuantity, text, parse, requireThat, verifyReservedDate } from "../stage3/validation.js";

type Tx = Prisma.TransactionClient;
const managers = ["ADMIN","SUPERVISOR"];
const workers = ["WAREHOUSE_STAFF"];
const assignment = z.strictObject({assignedToId:id});
const scan = z.strictObject({
  itemId:id, quantity:positiveQuantity,
  barcode:z.string().trim().min(1).max(150).optional(),
  sku:z.string().trim().min(1).max(100).optional(),
});
const parcel = z.strictObject({
  actualWeight:z.number().positive().max(99999999.99).multipleOf(0.01).optional(),
  contents:z.array(z.strictObject({orderItemId:id,quantity:positiveQuantity})).min(1).max(100),
});
const links = z.array(z.object({itemId:id,allocationId:id}));
const product = {select:{id:true,sku:true,productName:true,barcodes:{select:{barcodeValue:true}}}};
const line = {select:{id:true,productId:true,quantity:true,product}};
const pickInclude = {pickTaskItems:{include:{orderItem:line,location:{select:{locationCode:true}}}}};
const packInclude = {packingItems:{include:{orderItem:line}},parcels:true};
const missing = (value:unknown) => requireThat(value,"Task or session not found","NOT_FOUND",404);

async function reservations(tx:Tx, orderId:number, status:string, now:Date) {
  const o=await tx.order.findUnique({where:{id:orderId},include:{
    owner:true,orderItems:{include:{product:true,stockAllocations:{include:{balance:{include:{
      lot:true,location:{include:{zone:{include:{warehouse:true}}}},
    }}}}}}
  }});
  requireThat(o && o.status===status && o.owner.active && !o.trackingNumber && o.orderItems.length,"Order is not eligible");
  const warehouses=new Set<number>();
  for(const i of o.orderItems){
    requireThat(i.product.active && i.product.ownerId===o.ownerId && i.quantity>0 &&
      i.stockAllocations.reduce((n,a)=>n+a.allocatedQuantity,0)===i.quantity,"Invalid order allocation");
    for(const a of i.stockAllocations){
      const b=a.balance, zone=b.location.zone;
      warehouses.add(zone.warehouseId);
      requireThat(a.status==="ALLOCATED" && a.allocatedQuantity>0 && b.productId===i.productId &&
        b.quantityAllocated>=a.allocatedQuantity && b.quantityOnHand>=b.quantityAllocated &&
        b.location.locationType === "STORAGE" && b.location.active && zone.active && zone.warehouse.active,"Reservation no longer eligible");
      verifyReservedDate(b.lot?.expiryDate ?? null, i.product.tracksExpiry, now);
    }
  }
  requireThat(warehouses.size===1,"Warehouse mismatch");
  return o.orderItems.flatMap(i=>i.stockAllocations);
}

// The original pick item has no allocation FK. Persist the exact mapping once,
// including allocations of different lots in the same bin.
async function mapping(tx:Tx,taskId:number){
  const events=await tx.auditLog.findMany({where:{tableName:"pick_tasks",recordId:taskId,actionType:"PICK_CREATED"},take:2});
  requireThat(events.length===1,"Missing or ambiguous allocation mapping");
  const result=links.safeParse(events[0].newValues);
  requireThat(result.success,"Malformed allocation mapping");
  const map=new Map(result.data.map(m=>[m.itemId,m.allocationId]));
  requireThat(map.size===result.data.length && new Set(map.values()).size===map.size,"Duplicate allocation mapping");
  return map;
}
async function verifyPick(tx:Tx,orderId:number,status:string,now:Date){
  const allocations=await reservations(tx,orderId,status,now);
  const tasks=await tx.pickTask.findMany({where:{orderId},include:{pickTaskItems:true}});
  const task=tasks[0];
  requireThat(tasks.length===1 && task && task.pickTaskItems.length===allocations.length,"Invalid task coverage");
  const map=await mapping(tx,task.id);
  requireThat(map.size===allocations.length,"Invalid allocation mapping size");
  const remaining=new Map(allocations.map(a=>[a.id,a]));
  const verified=task.pickTaskItems.map(i=>{
    const a=remaining.get(map.get(i.id)??0);
    requireThat(a && a.orderItemId===i.orderItemId && a.balance.locationId===i.locationId &&
      a.allocatedQuantity===i.requiredQuantity && !i.locationScanSkipped,"Invalid pick allocation");
    remaining.delete(a.id);
    if(status!=="PICKING") requireThat(task.status==="COMPLETED" && i.pickedQuantity===i.requiredQuantity && i.status==="COMPLETED","Picking incomplete");
    return {item:i,allocation:a};
  });
  return verified;
}

export class FulfillmentService extends OrderService {
  async browse(actor:Actor,kind:"picking"|"packing",q:{page:number;pageSize:number;direction:"asc"|"desc";status?:string;orderId?:number;assignedToId?:number},recordId?:number){
    return this.db.$transaction(async tx=>{
      const scope=await this.scope(tx,actor,kind+".read");
      requireThat(!scope.owners,"Forbidden","FORBIDDEN",403);
      const staff=scope.assigned?actor.userId:q.assignedToId;
      const common={id:recordId,orderId:q.orderId,status:q.status};
      const page={take:q.pageSize,skip:(q.page-1)*q.pageSize,orderBy:{id:q.direction}};
      const rowsInfo={page:q.page,pageSize:q.pageSize};
      const history=async(tableName:string)=>tx.auditLog.findMany({where:{tableName,recordId},
        select:{actionType:true,userId:true,createdAt:true,newValues:true},orderBy:{id:"asc"}});
      if(kind==="picking"){
        const where={...common,assignedToId:staff};
        if(!recordId)return {...rowsInfo,total:await tx.pickTask.count({where}),rows:await tx.pickTask.findMany({where,...page,include:pickInclude})};
        const task=await tx.pickTask.findFirst({where,include:pickInclude});
        if(!task)return missing(task);
        const map=await mapping(tx,recordId);
        const allocations=await tx.stockAllocation.findMany({where:{id:{in:[...map.values()]},orderItem:{orderId:task.orderId}},
          include:{balance:{select:{lot:true,locationId:true}}}});
        const byId=new Map(allocations.map(a=>[a.id,a]));
        requireThat(map.size===task.pickTaskItems.length,"Invalid allocation mapping size");
        return {...task,history:await history("pick_tasks"),pickTaskItems:task.pickTaskItems.map(i=>{
          const allocation=byId.get(map.get(i.id)??0);
          requireThat(allocation && allocation.orderItemId===i.orderItemId &&
            allocation.balance.locationId===i.locationId && allocation.allocatedQuantity===i.requiredQuantity,
            "Invalid pick allocation");
          return {...i,allocation};
        })};
      }
      const where={...common,packedById:staff};
      if(!recordId)return {...rowsInfo,total:await tx.packingSession.count({where}),rows:await tx.packingSession.findMany({where,...page,include:packInclude})};
      const session=await tx.packingSession.findFirst({where,include:packInclude});
      if(!session)return missing(session);
      return {...session,history:await history("packing_sessions")};
    },{isolationLevel:"RepeatableRead"});
  }
  parcels(actor:Actor,orderId:number){
    return this.db.$transaction(async tx=>{
      const scope=await this.scope(tx,actor,"orders.read");
      const order=await tx.order.findFirst({where:{id:orderId,ownerId:scope.owners?{in:scope.owners}:undefined},
        select:{id:true,ownerId:true,orderNumber:true,status:true,orderItems:{select:{id:true,quantity:true,product:{select:{ownerId:true}}}},packingSessions:{where:{status:"COMPLETED"},include:{parcels:true}}}});
      requireThat(order && !scope.assigned,"Order not found","NOT_FOUND",404);
      const {packingSessions,orderItems,ownerId,...header}=order;
      requireThat(orderItems.every(i=>i.product.ownerId===ownerId),"Invalid parcel ownership");
      const parcels=packingSessions.flatMap(s=>s.parcels);
      const manifests=await tx.auditLog.findMany({where:{tableName:"parcels",actionType:"PARCEL_PREPARED",recordId:{in:parcels.map(p=>p.id)}}});
      const contents=new Map<number,z.infer<typeof parcel>["contents"]>();
      const remaining=new Map(orderItems.map(i=>[i.id,i.quantity]));
      for(const event of manifests){
        const parsed=parcel.shape.contents.safeParse(event.newValues);
        requireThat(parsed.success && !contents.has(event.recordId),"Invalid or duplicate parcel manifest");
        for(const line of parsed.data){
          const left=remaining.get(line.orderItemId);
          requireThat(left!==undefined && left>=line.quantity,"Parcel order or quantity mismatch");
          remaining.set(line.orderItemId,left-line.quantity);
        }
        contents.set(event.recordId,parsed.data);
      }
      if(manifests.length || order.status==="READY_FOR_SHIPPING"){
        requireThat(parcels.length && contents.size===parcels.length && [...remaining.values()].every(n=>n===0),
          "Incomplete parcel manifest");
      }
      return {...header,parcels:parcels.map(p=>({...p,contents:contents.get(p.id)??null}))};
    });
  }
  generate(actor:Actor,key:string,raw:unknown){
    const input=parse(z.strictObject({orderId:id}),raw);
    return this.command(actor,managers,"picking.assign",key,{action:"generate",input},async tx=>{
      const allocations=await reservations(tx,input.orderId,"READY_FOR_PICKING",this.now());
      requireThat(!await tx.pickTask.count({where:input}) && !await tx.packingSession.count({where:input}),"Fulfillment already exists");
      const task=await tx.pickTask.create({data:input});
      const map=[];
      for(const a of allocations){
        const item=await tx.pickTaskItem.create({data:{pickTaskId:task.id,orderItemId:a.orderItemId,
          locationId:a.balance.locationId,requiredQuantity:a.allocatedQuantity}});
        map.push({itemId:item.id,allocationId:a.id});
      }
      await this.audit(tx,actor,"PICK_CREATED","pick_tasks",task.id,map);
      return task;
    });
  }
  pick(actor:Actor,key:string,taskId:number,action:"assign"|"start"|"confirm"|"shortage"|"review"|"complete",raw:unknown){
    const permission=action==="assign"?"picking.assign":action==="review"?"picking.review":"picking.work";
    return this.command(actor,permission==="picking.work"?workers:managers,permission,key,{action,taskId,raw},async tx=>{
      const task=await tx.pickTask.findUnique({where:{id:taskId},include:pickInclude});
      requireThat(task,"Task not found","NOT_FOUND",404);
      if(permission==="picking.work")requireThat(task.assignedToId===actor.userId,"Not assigned","FORBIDDEN",403);
      const where={id:taskId};
      const order={id:task.orderId};
      let data:Prisma.PickTaskUncheckedUpdateInput={};
      if(action==="assign"){
        const {assignedToId}=parse(assignment,raw);
        requireThat(task.status==="PENDING","Task already started");
        await this.staff(tx,assignedToId);
        await reservations(tx,task.orderId,"READY_FOR_PICKING",this.now());
        data={assignedToId};
      }else if(action==="start"){
        parse(z.strictObject({}),raw);
        requireThat(task.status==="PENDING","Task already started");
        await reservations(tx,task.orderId,"READY_FOR_PICKING",this.now());
        await tx.order.update({where:order,data:{status:"PICKING"}});
        data={status:"IN_PROGRESS"};
      }else{
        requireThat(task.status===(action==="review"?"SHORTAGE":"IN_PROGRESS"),"Task is not open for this action");
        const verified=await verifyPick(tx,task.orderId,"PICKING",this.now());
        if(action==="confirm"){
          const q=parse(scan.extend({locationCode:text,lotNumber:text.optional()}),raw);
          const i=task.pickTaskItems.find(i=>i.id===q.itemId);
          requireThat(i && i.location.locationCode===q.locationCode,"Wrong item or location","VALIDATION",422);
          const a=verified.find(v=>v.item.id===i.id)?.allocation;
          requireThat(a && a.balance.lot?.lotNumber===q.lotNumber,"Lot mismatch","VALIDATION",422);
          await this.confirmProduct(tx,i.orderItem.productId,q);
          const pickedQuantity=i.pickedQuantity+q.quantity;
          requireThat(pickedQuantity<=i.requiredQuantity,"Excess pick");
          await tx.pickTaskItem.update({where:{id:i.id},data:{pickedQuantity,status:pickedQuantity===i.requiredQuantity?"COMPLETED":"IN_PROGRESS"}});
        }else if(action==="shortage"){
          const q=parse(z.strictObject({itemId:id,reason:text}),raw);
          const i=task.pickTaskItems.find(i=>i.id===q.itemId);
          requireThat(i && i.requiredQuantity>i.pickedQuantity,"No outstanding quantity");
          data={status:"SHORTAGE"};
          raw={...q,missing:i.requiredQuantity-i.pickedQuantity};
        }else if(action==="review"){
          parse(z.strictObject({reason:text}),raw);
          requireThat(task.assignedToId!==actor.userId,"Independent review required","FORBIDDEN",403);
          data={status:"IN_PROGRESS"};
        }else{
          parse(z.strictObject({}),raw);
          requireThat(task.pickTaskItems.every(i=>i.pickedQuantity===i.requiredQuantity && i.status==="COMPLETED"),"Incomplete picking");
          data={status:"COMPLETED",completedAt:this.now()};
          await tx.order.update({where:order,data:{status:"PICKED"}});
        }
      }
      await this.audit(tx,actor,"PICK_"+action.toUpperCase(),"pick_tasks",taskId,raw);
      return tx.pickTask.update({where,data,include:pickInclude});
    });
  }
  openPacking(actor:Actor,key:string,raw:unknown){
    const input=parse(assignment.extend({orderId:id}),raw);
    return this.command(actor,managers,"packing.assign",key,input,async tx=>{
      await this.staff(tx,input.assignedToId);
      await verifyPick(tx,input.orderId,"PICKED",this.now());
      requireThat(!await tx.packingSession.count({where:{orderId:input.orderId}}),"Packing already started");
      const items=await tx.orderItem.findMany({where:{orderId:input.orderId}});
      const session=await tx.packingSession.create({data:{orderId:input.orderId,packedById:input.assignedToId,
        packingItems:{create:items.map(i=>({orderItemId:i.id}))}},include:packInclude});
      await tx.order.update({where:{id:input.orderId},data:{status:"PACKING"}});
      await this.audit(tx,actor,"PACK_STARTED","packing_sessions",session.id,input);
      return session;
    });
  }
  pack(actor:Actor,key:string,sessionId:number,action:"confirm"|"complete",raw:unknown){
    return this.command(actor,workers,"packing.work",key,{action,sessionId,raw},async tx=>{
      const where={id:sessionId};
      const session=await tx.packingSession.findUnique({where,include:packInclude});
      requireThat(session,"Session not found","NOT_FOUND",404);
      requireThat(session.packedById===actor.userId,"Not assigned","FORBIDDEN",403);
      requireThat(session.status==="IN_PROGRESS" && !session.parcels.length,"Packing is closed");
      const picks=await verifyPick(tx,session.orderId,"PACKING",this.now());
      const ids=new Set(picks.map(p=>p.item.orderItemId));
      requireThat(ids.size===session.packingItems.length && session.packingItems.every(i=>ids.has(i.orderItemId)),"Packing lines mismatch");
      if(action==="confirm"){
        const q=parse(scan,raw);
        const i=session.packingItems.find(i=>i.id===q.itemId);
        requireThat(i,"Wrong packing item","VALIDATION",422);
        await this.confirmProduct(tx,i.orderItem.productId,q);
        const checkedQuantity=i.checkedQuantity+q.quantity;
        requireThat(checkedQuantity<=i.orderItem.quantity,"Excess packed quantity");
        const result=await tx.packingItem.update({where:{id:i.id},data:{checkedQuantity,
          verificationStatus:checkedQuantity===i.orderItem.quantity?"VERIFIED":"IN_PROGRESS"}});
        await this.audit(tx,actor,"PACK_CONFIRMED","packing_sessions",sessionId,q);
        return result;
      }
      const input=parse(z.strictObject({parcels:z.array(parcel).min(1).max(50)}),raw);
      const remaining=new Map<number,number>();
      for(const i of session.packingItems){
        requireThat(i.verificationStatus==="VERIFIED" && i.checkedQuantity===i.orderItem.quantity,"Incomplete packing");
        remaining.set(i.orderItemId,i.checkedQuantity);
      }
      for(const p of input.parcels)for(const c of p.contents){
        const left=remaining.get(c.orderItemId);
        requireThat(left!==undefined && left>=c.quantity,"Invalid parcel contents");
        remaining.set(c.orderItemId,left-c.quantity);
      }
      requireThat([...remaining.values()].every(n=>n===0),"Parcel contents incomplete");
      const closedAt=this.now();
      for(const p of input.parcels){
        const row=await tx.parcel.create({data:{packingId:sessionId,actualWeight:p.actualWeight,status:"CLOSED",closedAt}});
        await this.audit(tx,actor,"PARCEL_PREPARED","parcels",row.id,p.contents);
      }
      await tx.order.update({where:{id:session.orderId},data:{status:"READY_FOR_SHIPPING"}});
      await this.audit(tx,actor,"PACK_COMPLETED","packing_sessions",sessionId,input);
      return tx.packingSession.update({where,data:{status:"COMPLETED",completedAt:closedAt},include:packInclude});
    });
  }
}
