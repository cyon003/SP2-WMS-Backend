import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { authenticate, bearer, requirePermission } from "../auth/http.js";
import type { AuthService } from "../auth/service.js";
import { authorizedStage3 } from "../auth/stage3.js";
import { id, keySchema, parse, requireThat } from "./validation.js";

const number = (value: unknown) => parse(z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(id), value);
const empty = z.object({}).strict();
function query(req: Request) {
  const q: Record<string, unknown> = { ...req.query };
  for (const k of ["ownerId","productId","warehouseId","zoneId","locationId","lotId","page","pageSize","warningDays"])
    if (Object.hasOwn(q,k)) q[k] = number(q[k]);
  return q;
}
function first<T>(rows: T[]) {
  requireThat(rows.length, "Inventory record not found", "NOT_FOUND", 404);
  return rows[0]!;
}

export function inventoryRouter(auth: AuthService) {
  const router = Router();
  router.use(authenticate(auth));
  const read = requirePermission("inventory.read");
  const history = requirePermission("inventory.movements.read");
  const context = (req: Request) => authorizedStage3(auth, bearer(req));

  const inventory = (monitorExpiry: boolean) => async (req: Request, res: Response) => {
    const { actor, service } = await context(req);
    const q = query(req);
    if (req.params.productId) {
      requireThat(!Object.hasOwn(q,"productId"), "Duplicate product filter", "VALIDATION", 422);
      q.productId = number(req.params.productId);
    }
    const summary = /\/summary\/?$/i.test(req.path);
    const groupBy = summary ? parse(z.enum(["product","seller","warehouse","location"]).optional(),q.groupBy) : undefined;
    if (summary) delete q.groupBy;
    const result = await service.inventory(actor,q,undefined,groupBy,monitorExpiry);
    res.json(summary ? result.summary : result);
  };
  router.get(["/", "/summary", "/products/:productId"], read, inventory(false));
  router.get(["/expiry", "/expiry/summary"], read, requirePermission("inventory.expiry.read"), inventory(true));
  router.get(["/lots", "/lots/:id"], read, async (req,res) => {
    const { actor, service } = await context(req);
    const detail = req.params.id ? number(req.params.id) : undefined;
    if (detail) parse(empty, req.query);
    const result = await service.inventoryLots(actor,query(req),detail);
    res.json(detail ? first(result.rows) : result);
  });
  router.get(["/movements", "/movements/:id", "/transfers"], history, async (req,res) => {
    const { actor, service } = await context(req);
    const q = query(req);
    const detail = req.params.id ? number(req.params.id) : undefined;
    if (detail) parse(empty, q);
    if (/^\/transfers\/?$/i.test(req.path)) {
      requireThat(q.movementType === undefined || q.movementType === "TRANSFER", "Transfer history only", "VALIDATION", 422);
      q.movementType = "TRANSFER";
    }
    const result = await service.movements(actor,q,detail);
    res.json(detail ? first(result.rows) : result);
  });
  router.post("/transfers", requirePermission("inventory.transfer"), async (req,res) => {
    parse(empty,req.query);
    const { actor, service } = await context(req);
    res.json(await service.transfer(actor,parse(keySchema,req.get("Idempotency-Key")),req.body));
  });
  router.get("/:id", read, async (req,res) => {
    parse(empty,req.query);
    const { actor, service } = await context(req);
    const { lots, productId, ownerId, ownerName, sku, productName, barcodes } =
      first((await service.inventory(actor,{},number(req.params.id))).rows);
    res.json({ productId, ownerId, ownerName, sku, productName, barcodes, ...first(lots) });
  });
  return router;
}
