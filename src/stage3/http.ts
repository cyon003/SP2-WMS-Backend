import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { z } from "zod";
import { authenticate, bearer, requirePermission } from "../auth/http.js";
import { AuthService } from "../auth/service.js";
import { authorizedStage3 } from "../auth/stage3.js";
import { id, keySchema, parse, requireThat, text, inspectionInput, completePutawayInput } from "./validation.js";

const empty = z.object({}).strict();
const assignment = z.object({ assignedToId: id }).strict();
const review = z.object({ approve: z.boolean(), reason: text }).strict();
const pathId = (value: unknown) => parse(z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(id), value);
const requestKey = (req: Request) => parse(keySchema, req.get("Idempotency-Key"));
const noBody = (req: Request) => parse(empty, req.body ?? {});
function query(req: Request) {
  const result: Record<string, unknown> = { ...req.query };
  for (const key of ["ownerId", "warehouseId", "assignedToId", "receiptId", "locationId", "page", "pageSize"])
    if (key in result) result[key] = pathId(result[key]);
  return result;
}
function progress<T extends { items: { acceptedQuantity: number; expectedQuantity: number; receivedQuantity: number; damagedQuantity: number; rejectedQuantity: number; putawayTasks: { quantity: number; status: string }[] }[] }>(receipt: T) {
  const totals = receipt.items.reduce((p, item) => {
    p.expected += item.expectedQuantity;
    p.received += item.receivedQuantity;
    p.accepted += item.acceptedQuantity;
    p.damaged += item.damagedQuantity;
    p.rejected += item.rejectedQuantity;
    p.planned += item.putawayTasks.reduce((n, task) => n + task.quantity, 0);
    p.stored += item.putawayTasks.filter((task) => task.status === "COMPLETED").reduce((n, task) => n + task.quantity, 0);
    return p;
  }, { expected: 0, received: 0, accepted: 0, damaged: 0, rejected: 0, planned: 0, stored: 0 });
  return { ...receipt, progress: { ...totals, awaitingPutaway: totals.accepted - totals.stored, unassignedPutaway: totals.accepted - totals.planned } };
}

export function receivingRouter(auth: AuthService) {
  const router = Router();
  type Context = Awaited<ReturnType<typeof authorizedStage3>>;
  function route(method: "get" | "post" | "patch", path: string, permission: string,
    work: (req: Request, context: Context) => Promise<unknown>, status = 200, list = false) {
    const handler: RequestHandler = async (req, res) => {
      if (!list) parse(empty, req.query);
      const context = await authorizedStage3(auth, bearer(req));
      res.status(status).json(await work(req, context));
    };
    router[method](path, authenticate(auth), requirePermission(permission), handler);
  }
  route("post", "/receipts", "receiving.create", (req, { service, actor }) =>
    service.createReceipt(actor, requestKey(req), req.body), 201);
  route("get", "/receipts", "receiving.read", async (req, { service, actor }) => {
    const result = await service.listReceipts(actor, query(req));
    return { ...result, rows: result.rows.map(progress) };
  }, 200, true);
  route("get", "/receipts/:id", "receiving.read", async (req, { service, actor }) =>
    progress(await service.getReceipt(actor, pathId(req.params.id))));
  route("patch", "/receipts/:id", "receiving.update", (req, { service, actor }) =>
    service.updateDraft(actor, requestKey(req), pathId(req.params.id), req.body));
  route("post", "/receipts/:id/assign", "receiving.assign", (req, { service, actor }) =>
    service.assignReceipt(actor, requestKey(req), pathId(req.params.id), parse(assignment, req.body).assignedToId));
  for (const action of ["receive", "inspect"] as const) {
    route("post", `/receipts/:id/${action}`, "receiving.inspect", (req, { service, actor }) => {
      const input = parse(inspectionInput, req.body);
      // These are explicit draft/final inspection commands over the same domain operation.
      requireThat(req.body.final === undefined || input.final === (action === "inspect"),
        "Use receive for provisional quantities and inspect for final inspection", "VALIDATION", 422);
      return service.receive(actor, requestKey(req), pathId(req.params.id), { ...input, final: action === "inspect" });
    });
  }
  route("post", "/receipt-items/:id/review", "receiving.approve", (req, { service, actor }) => {
    const input = parse(review, req.body);
    return service.reviewDiscrepancy(actor, requestKey(req), pathId(req.params.id), input.approve, input.reason);
  });
  route("post", "/receipts/:id/complete", "receiving.complete", (req, { service, actor }) => {
    noBody(req); return service.completeReceiving(actor, requestKey(req), pathId(req.params.id));
  });
  route("post", "/receipts/:id/cancel", "receiving.cancel", (req, { service, actor }) => {
    noBody(req); return service.cancelReceipt(actor, requestKey(req), pathId(req.params.id));
  });
  route("get", "/receipts/:id/product-lookup", "receiving.read", (req, { service, actor }) => {
    const scan = parse(z.object({ barcode: z.string().trim().min(1).max(150).optional(), sku: z.string().trim().min(1).max(100).optional() }).strict(), req.query);
    requireThat(Boolean(scan.barcode) !== Boolean(scan.sku), "Provide exactly one barcode or SKU", "VALIDATION", 422);
    return scan.barcode ? service.resolveBarcode(actor, pathId(req.params.id), scan.barcode)
      : service.resolveSku(actor, pathId(req.params.id), scan.sku!);
  }, 200, true);
  route("post", "/putaway-tasks", "putaway.assign", (req, { service, actor }) =>
    service.createPutaway(actor, requestKey(req), req.body), 201);
  route("get", "/putaway-tasks", "putaway.read", (req, { service, actor }) =>
    service.listPutaway(actor, query(req)), 200, true);
  route("get", "/putaway-tasks/:id", "putaway.read", (req, { service, actor }) =>
    service.getPutaway(actor, pathId(req.params.id)));
  route("post", "/putaway-tasks/:id/assign", "putaway.assign", (req, { service, actor }) =>
    service.assignPutaway(actor, requestKey(req), pathId(req.params.id), parse(assignment, req.body).assignedToId));
  route("post", "/putaway-tasks/:id/complete", "putaway.complete", (req, { service, actor }) => {
    const input = parse(completePutawayInput.omit({ taskId: true }), req.body);
    requireThat(Boolean(input.barcode) !== Boolean(input.sku), "Provide exactly one barcode or SKU", "VALIDATION", 422);
    return service.completePutaway(actor, requestKey(req), { ...input, taskId: pathId(req.params.id) });
  });
  return router;
}
