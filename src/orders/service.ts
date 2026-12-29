import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";
import { Stage3Service, type Actor } from "../stage3/service.js";
import { id, positiveQuantity, parse, requireThat, verifyReservedDate, outboundDateEligible, text } from "../stage3/validation.js";

type Tx = Prisma.TransactionClient;
const lines = z.array(z.strictObject({productId:id, quantity:positiveQuantity})).min(1).max(100)
  .refine(xs => new Set(xs.map(x=>x.productId)).size === xs.length, "Duplicate product");
const draft = z.strictObject({items:lines});
const create = draft.extend({ownerId:id, orderNumber:z.string().trim().min(1).max(100)});
const destination = z.strictObject({warehouseId:id});
const management = ["ADMIN","SUPERVISOR"];
const office = ["ADMIN","OFFICE_STAFF"];
const product = {select:{id:true,ownerId:true,sku:true,productName:true,tracksExpiry:true,active:true}};
const balance = {include:{lot:true,location:{include:{zone:{include:{warehouse:true}}}}}};
const include = {
  owner:{select:{ownerName:true,active:true}},
  orderItems:{include:{product,stockAllocations:{include:{balance}},
    _count:{select:{pickTaskItems:true,packingItems:true}}}},
  _count:{select:{pickTasks:true,packingSessions:true}},
} satisfies Prisma.OrderInclude;
type Detail = Prisma.OrderGetPayload<{include:typeof include}>;
const list = z.strictObject({
  ownerId:id.optional(),productId:id.optional(),warehouseId:id.optional(),
  search:z.string().trim().min(1).max(100).optional(),sku:z.string().trim().min(1).max(100).optional(),
  status:z.string().regex(/^[A-Z_]{1,30}$/).optional(),
  allocationStatus:z.enum(["ALLOCATED","RELEASED"]).optional(),
  from:z.iso.date().optional(),to:z.iso.date().optional(),
  sort:z.enum(["createdAt","orderNumber","status","id"]).default("createdAt"),
  direction:z.enum(["asc","desc"]).default("desc"),
  page:id.max(100000).default(1),pageSize:id.max(100).default(25),
}).refine(q=>!q.from || !q.to || q.from<=q.to,"Reversed date range");

function untouched(o:Detail) {
  requireThat(!o.trackingNumber && !o._count.pickTasks && !o._count.packingSessions &&
    o.orderItems.every(i=>!i._count.pickTaskItems && !i._count.packingItems),
    "Fulfillment has already started");
}
function pending(o:Detail) {
  untouched(o);
  requireThat(o.status==="PENDING" && o.orderItems.length &&
    o.orderItems.every(i=>!i.stockAllocations.length && i.quantity>0),"Expected an unallocated pending order");
}
async function validate(tx:Tx,ownerId:number,items:{productId:number}[]) {
  requireThat(await tx.productOwner.findFirst({where:{id:ownerId,active:true}}),"Active seller required","VALIDATION",422);
  const count=await tx.product.count({where:{ownerId,active:true,id:{in:items.map(i=>i.productId)}}});
  requireThat(count===items.length,"Invalid, inactive or duplicate seller product","VALIDATION",422);
}
async function detail(tx:Tx,orderId:number,owners?:number[]) {
  const order=await tx.order.findFirst({where:{id:orderId,ownerId:owners?{in:owners}:undefined},include});
  requireThat(order && order.orderItems.every(i=>i.product.ownerId===order.ownerId &&
    i.stockAllocations.every(a=>a.balance.productId===i.productId)), "Order not found","NOT_FOUND",404);
  return order;
}

export class OrderService extends Stage3Service {
  private async orderScope(tx:Tx,actor:Actor) {
    const scope=await this.scope(tx,actor,"orders.read");
    requireThat(!scope.assigned,"Assigned tasks only","FORBIDDEN",403);
    return scope.owners;
  }
  orders(actor:Actor,raw:unknown) {
    const q=parse(list,raw);
    return this.db.$transaction(async tx=>{
      const owners=await this.orderScope(tx,actor);
      requireThat(!owners || !q.ownerId || owners.includes(q.ownerId),"Forbidden","FORBIDDEN",403);
      const where:Prisma.OrderWhereInput={
        ownerId:q.ownerId ?? (owners?{in:owners}:undefined),status:q.status,
        orderNumber:q.search?{contains:q.search,mode:"insensitive"}:undefined,
        createdAt:{gte:q.from?new Date(q.from+"T00:00:00+07:00"):undefined,
          lt:q.to?new Date(Date.parse(q.to+"T00:00:00+07:00")+86400000):undefined},
        orderItems:q.productId||q.sku||q.allocationStatus||q.warehouseId?{some:{
          productId:q.productId,product:{sku:q.sku},
          stockAllocations:q.allocationStatus||q.warehouseId?{some:{status:q.allocationStatus,
            balance:{location:{zone:{warehouseId:q.warehouseId}}}}}:undefined,
        }}:undefined,
      };
      const total=await tx.order.count({where});
      const rows=await tx.order.findMany({where,include:{_count:{select:{orderItems:true}}},
        orderBy:[{[q.sort]:q.direction},{id:q.direction}],skip:(q.page-1)*q.pageSize,take:q.pageSize});
      return {total,page:q.page,pageSize:q.pageSize,rows};
    },{isolationLevel:"RepeatableRead"});
  }
  readOrder(actor:Actor,orderId:number,view:"detail"|"history"|"allocations") {
    return this.db.$transaction(async tx=>{
      const owners=await this.orderScope(tx,actor);
      const o=await detail(tx,orderId,owners);
      if(view==="history") return tx.auditLog.findMany({where:{tableName:"orders",recordId:o.id},
        select:{actionType:true,createdAt:true,userId:!owners,newValues:!owners},orderBy:{id:"asc"}});
      const orderItems=o.orderItems.map(({_count,stockAllocations,...i})=>({...i,
        stockAllocations:stockAllocations.map(({balance:b,...a})=> owners ?
          {id:a.id,orderItemId:a.orderItemId,status:a.status,allocatedQuantity:a.allocatedQuantity,allocatedAt:a.allocatedAt} :
          {...a,lot:b.lot,locationCode:b.location.locationCode,locationId:b.locationId,warehouseId:b.location.zone.warehouseId})}));
      if(view==="allocations")return orderItems.flatMap(i=>i.stockAllocations);
      const {_count,...header}=o;
      return {...header,orderItems};
    });
  }
  createOrder(actor:Actor,key:string,raw:unknown) {
    const input=parse(create,raw);
    return this.command(actor,office,"orders.create",key,input,async tx=>{
      await validate(tx,input.ownerId,input.items);
      const {items,...header}=input;
      const o=await tx.order.create({data:{...header,orderItems:{create:items}},include:{orderItems:true}});
      await this.audit(tx,actor,"ORDER_CREATED","orders",o.id,input);
      return o;
    });
  }
  updateOrder(actor:Actor,key:string,orderId:number,raw:unknown) {
    const {items}=parse(draft,raw);
    return this.command(actor,office,"orders.update",key,{orderId,items},async tx=>{
      const o=await detail(tx,orderId);
      pending(o);
      requireThat(!o.batchId,"Imported order cannot be edited manually");
      await validate(tx,o.ownerId,items);
      for(const line of items){
        const old=o.orderItems.find(i=>i.productId===line.productId);
        if(old) await tx.orderItem.update({where:{id:old.id},data:{quantity:line.quantity}});
        else await tx.orderItem.create({data:{orderId,...line}});
      }
      await this.audit(tx,actor,"ORDER_UPDATED","orders",orderId,{items});
      return tx.order.findUniqueOrThrow({where:{id:orderId},include:{orderItems:true}});
    });
  }
  private async plan(tx:Tx,o:Detail,warehouseId:number) {
    pending(o);
    await validate(tx,o.ownerId,o.orderItems);
    requireThat(await tx.warehouse.findFirst({where:{id:warehouseId,active:true}}),"Active warehouse required","VALIDATION",422);
    const balances=await tx.inventoryBalance.findMany({where:{
      productId:{in:o.orderItems.map(i=>i.productId)},quantityOnHand:{gt:0},
      location:{active:true,locationType:"STORAGE",zone:{active:true,warehouseId}}},
      include:{lot:true},orderBy:[{lot:{expiryDate:{sort:"asc",nulls:"last"}}},{id:"asc"}]});
    const now=this.now();
    return o.orderItems.map(i=>{
      let remaining=i.quantity;
      const allocations=[];
      for(const b of balances){
        if(!remaining) break;
        if(b.productId!==i.productId || !outboundDateEligible(b.lot?.expiryDate ?? null, i.product.tracksExpiry, now))continue;
        const allocatedQuantity=Math.min(remaining,b.quantityOnHand-b.quantityAllocated);
        if(allocatedQuantity<=0)continue;
        allocations.push({orderItemId:i.id,balanceId:b.id,allocatedQuantity});
        remaining-=allocatedQuantity;
      }
      return {productId:i.productId,remaining,allocations};
    });
  }
  checkOrder(actor:Actor,orderId:number,raw:unknown) {
    const {warehouseId}=parse(destination,raw);
    return this.db.$transaction(async tx=>{
      const owners=await this.scope(tx,actor,"orders.allocate");
      requireThat(!owners.owners && !owners.assigned,"Forbidden","FORBIDDEN",403);
      const items=await this.plan(tx,await detail(tx,orderId),warehouseId);
      return {warehouseId,sufficient:items.every(i=>!i.remaining),items};
    });
  }
  allocateOrder(actor:Actor,key:string,orderId:number,raw:unknown) {
    const {warehouseId}=parse(destination,raw);
    return this.command(actor,management,"orders.allocate",key,{orderId,warehouseId},async tx=>{
      const plan=await this.plan(tx,await detail(tx,orderId),warehouseId);
      requireThat(plan.every(i=>!i.remaining),"Insufficient eligible stock","INSUFFICIENT_STOCK");
      const allocations=plan.flatMap(i=>i.allocations);
      for(const a of allocations){
        const result=await tx.$executeRaw`UPDATE "Inventory_Balances" SET quantity_allocated=quantity_allocated+${a.allocatedQuantity}, updated_at=CURRENT_TIMESTAMP
          WHERE balance_id=${a.balanceId} AND quantity_on_hand-quantity_allocated>=${a.allocatedQuantity}`;
        requireThat(result===1,"Stock changed","INSUFFICIENT_STOCK");
      }
      await tx.stockAllocation.createMany({data:allocations});
      const order=await tx.order.update({where:{id:orderId},data:{status:"ALLOCATED"}});
      await this.audit(tx,actor,"ORDER_ALLOCATED","orders",orderId,{warehouseId,allocations});
      return order;
    });
  }
  finishOrder(actor:Actor,key:string,orderId:number,action:"cancel"|"prepare",raw:unknown) {
    const input=action==="cancel"?parse(z.strictObject({reason:text}),raw):parse(z.strictObject({}),raw);
    return this.command(actor,management,"orders."+action,key,{orderId,input},async tx=>{
      const o=await detail(tx,orderId);
      untouched(o);
      const cancel=action==="cancel";
      if(cancel && o.status==="PENDING") pending(o);
      else {
        requireThat(o.status==="ALLOCATED" && o.orderItems.length,"Expected allocated order");
        if(!cancel) await validate(tx,o.ownerId,o.orderItems);
        const warehouses=new Set<number>();
        for(const i of o.orderItems){
          requireThat(i.quantity>0 && i.stockAllocations.reduce((n,a)=>n+a.allocatedQuantity,0)===i.quantity,"Incomplete reservation");
          for(const a of i.stockAllocations){
            const b=a.balance;
            warehouses.add(b.location.zone.warehouseId);
            requireThat(a.status==="ALLOCATED" && a.allocatedQuantity>0 && b.quantityAllocated>=a.allocatedQuantity,"Invalid allocation");
            if(cancel){
              const result=await tx.inventoryBalance.updateMany({where:{id:b.id,quantityAllocated:{gte:a.allocatedQuantity}},
                data:{quantityAllocated:{decrement:a.allocatedQuantity}}});
              requireThat(result.count===1,"Reservation changed");
              await tx.stockAllocation.update({where:{id:a.id},data:{status:"RELEASED"}});
            } else {
              requireThat(b.location.locationType === "STORAGE" && b.location.active && b.location.zone.active && b.location.zone.warehouse.active,"Reservation no longer eligible");
              verifyReservedDate(b.lot?.expiryDate ?? null, i.product.tracksExpiry, this.now());
            }
          }
        }
        requireThat(cancel || warehouses.size===1,"Multiple warehouses");
      }
      const order=await tx.order.update({where:{id:orderId},data:{status:cancel?"CANCELLED":"READY_FOR_PICKING"}});
      await this.audit(tx,actor,cancel?"ORDER_CANCELLED":"ORDER_PREPARED","orders",orderId,input);
      return order;
    });
  }
}
