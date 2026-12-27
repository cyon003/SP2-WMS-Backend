import type { Request, Response } from "express";
import { z } from "zod";
import { assertOwnerAccess } from "../services/owner-access.service.js";
import { approveInboundRequest, createInboundRequestDraft, rejectInboundRequest, submitInboundRequest, updateInboundRequestDraft } from "../services/inbound-request.service.js";
import { createGoodsReceipt } from "../services/goods-receipt.service.js";
import { recordReceivingInspection } from "../services/receiving-inspection.service.js";
import { createGoodsReceiptSchema, createInboundRequestSchema, discrepancyApprovalListSchema, goodsReceiptListSchema, idParamSchema, inboundRequestListSchema, inspectionInputSchema, receiptIdParamSchema, receiptItemParamSchema, requestIdParamSchema } from "../validation/receiving.schemas.js";
import { getGoodsReceipt, getInboundRequest, getReceivingInspection, listGoodsReceipts, listInboundRequestHistory, listInboundRequests, listReceivingDiscrepancyApprovals } from "../services/receiving-query.service.js";

const actionSchema = z.object({ note: z.string().optional() }).strict();
const rejectSchema = z.object({ note: z.string().optional(), rejectionReason: z.string().optional() }).strict();

function ownerFilter(auth: NonNullable<Request["auth"]>, ownerId?: number) {
  if (ownerId !== undefined) assertOwnerAccess(auth, ownerId);
  return ownerId;
}

export async function listInboundRequestsController(req: Request, res: Response) {
  const filters = inboundRequestListSchema.parse(req.query);
  return res.json(await listInboundRequests(req.auth!.ownerIds, { ...filters, ownerId: ownerFilter(req.auth!, filters.ownerId) }));
}

export async function createInboundRequestController(req: Request, res: Response) {
  const input = createInboundRequestSchema.parse(req.body);
  assertOwnerAccess(req.auth!, input.ownerId);
  const result = await createInboundRequestDraft(input, req.auth!.userId);
  return res.status(201).json(result);
}

export async function getInboundRequestController(req: Request, res: Response) {
  const { requestId } = requestIdParamSchema.parse(req.params);
  return res.json(await getInboundRequest(requestId, req.auth!.ownerIds));
}

export async function updateInboundRequestController(req: Request, res: Response) {
  const { requestId } = requestIdParamSchema.parse(req.params);
  if (req.body?.ownerId !== undefined) assertOwnerAccess(req.auth!, z.coerce.number().int().positive().parse(req.body.ownerId));
  const current = await getInboundRequest(requestId, req.auth!.ownerIds);
  const result = await updateInboundRequestDraft(requestId, req.body);
  assertOwnerAccess(req.auth!, result.ownerId ?? current.ownerId);
  return res.json(result);
}

export async function submitInboundRequestController(req: Request, res: Response) {
  const { requestId } = requestIdParamSchema.parse(req.params);
  await getInboundRequest(requestId, req.auth!.ownerIds);
  const body = actionSchema.parse(req.body ?? {});
  return res.json(await submitInboundRequest({ requestId, actorId: req.auth!.userId, note: body.note }));
}

export async function approveInboundRequestController(req: Request, res: Response) {
  const { requestId } = requestIdParamSchema.parse(req.params);
  await getInboundRequest(requestId, req.auth!.ownerIds);
  const body = actionSchema.parse(req.body ?? {});
  return res.json(await approveInboundRequest({ requestId, actorId: req.auth!.userId, note: body.note }));
}

export async function rejectInboundRequestController(req: Request, res: Response) {
  const { requestId } = requestIdParamSchema.parse(req.params);
  await getInboundRequest(requestId, req.auth!.ownerIds);
  const body = rejectSchema.parse(req.body ?? {});
  return res.json(await rejectInboundRequest({ requestId, actorId: req.auth!.userId, note: body.note, rejectionReason: body.rejectionReason }));
}

export async function inboundRequestHistoryController(req: Request, res: Response) {
  const { requestId } = requestIdParamSchema.parse(req.params);
  const page = z.object({ page: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().positive().max(100).default(25) }).strict().parse(req.query);
  return res.json(await listInboundRequestHistory(requestId, req.auth!.ownerIds, page));
}

export async function listGoodsReceiptsController(req: Request, res: Response) {
  const filters = goodsReceiptListSchema.parse(req.query);
  return res.json(await listGoodsReceipts(req.auth!.ownerIds, { ...filters, ownerId: ownerFilter(req.auth!, filters.ownerId) }));
}

export async function createGoodsReceiptController(req: Request, res: Response) {
  const input = createGoodsReceiptSchema.parse(req.body);
  assertOwnerAccess(req.auth!, input.ownerId);
  const result = await createGoodsReceipt(input, req.auth!.userId);
  return res.status(201).json(result);
}

export async function getGoodsReceiptController(req: Request, res: Response) {
  const { receiptId } = receiptIdParamSchema.parse(req.params);
  return res.json(await getGoodsReceipt(receiptId, req.auth!.ownerIds));
}

export async function getReceivingInspectionController(req: Request, res: Response) {
  const { receiptId, itemId } = receiptItemParamSchema.parse(req.params);
  return res.json(await getReceivingInspection(receiptId, itemId, req.auth!.ownerIds));
}

export async function recordReceivingInspectionController(req: Request, res: Response) {
  const { receiptId, itemId } = receiptItemParamSchema.parse(req.params);
  await getReceivingInspection(receiptId, itemId, req.auth!.ownerIds);
  const input = inspectionInputSchema.parse(req.body);
  return res.json(await recordReceivingInspection(itemId, input));
}

export async function listReceivingApprovalsController(req: Request, res: Response) {
  const filters = discrepancyApprovalListSchema.parse(req.query);
  return res.json(await listReceivingDiscrepancyApprovals(req.auth!.ownerIds, { ...filters, ownerId: ownerFilter(req.auth!, filters.ownerId) }));
}
