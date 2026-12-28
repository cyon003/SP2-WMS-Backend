import { empty, numeric, pathId, requestKey } from "../stage3/http-input.js";
import {Router} from "express";
import type {Request} from "express";
import {z} from "zod";
import {authenticate,bearer,requirePermission} from "../auth/http.js";
import type {AuthService} from "../auth/service.js";
import {authorizedStage3} from "../auth/stage3.js";
import {id,parse} from "../stage3/validation.js";

const query=z.strictObject({
  orderId:numeric.optional(),assignedToId:numeric.optional(),
  status:z.enum(["PENDING","IN_PROGRESS","SHORTAGE","COMPLETED"]).optional(),
  direction:z.enum(["asc","desc"]).default("desc"),
  page:numeric.pipe(id.max(100000)).default(1),pageSize:numeric.pipe(id.max(100)).default(25),
});
const noQuery=(req:Request)=>parse(empty, req.query);
export function fulfillmentRouter(auth:AuthService){
  const router=Router();
  const session=authenticate(auth);
  const context=(req:Request)=>authorizedStage3(auth,bearer(req));
  for(const kind of ["picking","packing"] as const){
    const path=kind==="picking"?"/picking/tasks":"/packing/sessions";
    router.get([path,path+"/:id"],session,requirePermission(kind+".read"),async(req,res)=>{
      const {actor,service}=await context(req);
      const recordId=req.params.id?pathId(req.params.id):undefined;
      if(recordId)noQuery(req);
      res.json(await service.browse(actor,kind,parse(query,req.query),recordId));
    });
    router.post(path,session,requirePermission(kind+".assign"),async(req,res)=>{
      noQuery(req);
      const {actor,service}=await context(req);
      res.status(201).json(kind==="picking"?await service.generate(actor,requestKey(req),req.body):
        await service.openPacking(actor,requestKey(req),req.body));
    });
  }
  for(const action of ["assign","start","confirm","shortage","review","complete"] as const){
    const permission=action==="assign"?"picking.assign":action==="review"?"picking.review":"picking.work";
    router.post("/picking/tasks/:id/"+action,session,requirePermission(permission),async(req,res)=>{
      noQuery(req);
      const {actor,service}=await context(req);
      res.json(await service.pick(actor,requestKey(req),pathId(req.params.id),action,req.body??{}));
    });
  }
  for(const action of ["confirm","complete"] as const){
    router.post("/packing/sessions/:id/"+action,session,requirePermission("packing.work"),async(req,res)=>{
      noQuery(req);
      const {actor,service}=await context(req);
      res.json(await service.pack(actor,requestKey(req),pathId(req.params.id),action,req.body));
    });
  }
  router.get("/orders/:id/parcels",session,requirePermission("orders.read"),async(req,res)=>{
    noQuery(req);
    const {actor,service}=await context(req);
    res.json(await service.parcels(actor,pathId(req.params.id)));
  });
  return router;
}
