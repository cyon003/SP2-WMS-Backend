import { Router } from "express";
import { z } from "zod";
import { authenticate, bearer, requirePermission } from "../auth/http.js";
import { authorizedStage3 } from "../auth/stage3.js";
import type { AuthService } from "../auth/service.js";
import { id, keySchema, parse } from "../stage3/validation.js";

const numeric = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(id);
const empty = z.strictObject({});
export function orderRouter(auth: AuthService) {
  const router = Router();
  router.use(authenticate(auth));
  const read = requirePermission("orders.read");
  router.get("/", read, async (req,res)=>{
    const q:Record<string,unknown> = {...req.query};
    for(const name of ["ownerId","productId","warehouseId","page","pageSize"])
      if(Object.hasOwn(q,name)) q[name]=parse(numeric,q[name]);
    const {actor,service}=await authorizedStage3(auth,bearer(req));
    res.json(await service.orders(actor,q));
  });
  for(const view of ["detail","history","allocations"] as const){
    router.get(view==="detail"?"/:id":"/:id/"+view,read,async(req,res)=>{
      parse(empty,req.query);
      const {actor,service}=await authorizedStage3(auth,bearer(req));
      res.json(await service.readOrder(actor,parse(numeric,req.params.id),view));
    });
  }
  router.get("/:id/availability",requirePermission("orders.allocate"),async(req,res)=>{
    const q=parse(z.strictObject({warehouseId:numeric}),req.query);
    const {actor,service}=await authorizedStage3(auth,bearer(req));
    res.json(await service.checkOrder(actor,parse(numeric,req.params.id),q));
  });
  router.post("/",requirePermission("orders.create"),async(req,res)=>{
    parse(empty,req.query);
    const {actor,service}=await authorizedStage3(auth,bearer(req));
    res.status(201).json(await service.createOrder(actor,parse(keySchema,req.get("Idempotency-Key")),req.body));
  });
  for(const action of ["update","allocate","prepare","cancel"] as const){
    const method=action==="update"?"patch":"post";
    router[method](action==="update"?"/:id":"/:id/"+action,requirePermission("orders."+action),async(req,res)=>{
      parse(empty,req.query);
      const {actor,service}=await authorizedStage3(auth,bearer(req));
      const orderId=parse(numeric,req.params.id);
      const key=parse(keySchema,req.get("Idempotency-Key"));
      if(action==="update") res.json(await service.updateOrder(actor,key,orderId,req.body));
      else if(action==="allocate") res.json(await service.allocateOrder(actor,key,orderId,req.body));
      else res.json(await service.finishOrder(actor,key,orderId,action,req.body??{}));
    });
  }
  return router;
}
