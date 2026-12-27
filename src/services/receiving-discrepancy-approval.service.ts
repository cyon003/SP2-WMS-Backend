import { prisma } from "../lib/prisma.js";
import { receivingDiscrepancyApprovalSchema } from "../validation/receiving.schemas.js";
import { ReceivingNotFoundError } from "./receiving.errors.js";

function isUniqueConflict(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

export async function requestReceivingDiscrepancyApproval(input: unknown, actorId: number) {
  const data = receivingDiscrepancyApprovalSchema.parse(input);
  if (!Number.isInteger(actorId) || actorId <= 0) throw new Error("actorId must be a positive integer");

  const item = await prisma.goodsReceiptItem.findUnique({ where: { id: data.goodsReceiptItemId }, select: { id: true } });
  if (!item) throw new ReceivingNotFoundError("Goods receipt item", data.goodsReceiptItemId);

  const findPending = () => prisma.approvalRequest.findFirst({
    where: { goodsReceiptItemId: data.goodsReceiptItemId, status: "PENDING" },
    orderBy: { requestedAt: "asc" }
  });
  const pending = await findPending();
  if (pending) return pending;

  try {
    return await prisma.approvalRequest.create({
      data: {
        requestedById: actorId,
        requestType: data.requestType,
        referenceId: data.goodsReceiptItemId,
        reason: data.reason,
        goodsReceiptItemId: data.goodsReceiptItemId,
        status: "PENDING"
      }
    });
  } catch (error) {
    if (isUniqueConflict(error)) {
      const existing = await findPending();
      if (existing) return existing;
    }
    throw error;
  }
}
