import { verifyReceivingMaster } from "./receiving-master.js";
import { prisma } from "../lib/prisma.js";
import { inspectionInputSchema } from "../validation/receiving.schemas.js";
import { ReceivingConflictError, ReceivingNotFoundError } from "./receiving.errors.js";

export async function recordReceivingInspection(goodsReceiptItemId: number, input: unknown) {
  if (!Number.isInteger(goodsReceiptItemId) || goodsReceiptItemId <= 0) {
    throw new Error("goodsReceiptItemId must be a positive integer");
  }
  const data = inspectionInputSchema.parse(input);

  return prisma.$transaction(async (tx) => {
    // Serialize against Stage 3 assignment and inspection of the same receipt.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(31003, 1)::text`;
    const item = await tx.goodsReceiptItem.findUnique({
      where: { id: goodsReceiptItemId }, include: { goodsReceipt: true },
    });
    if (!item) throw new ReceivingNotFoundError("Goods receipt item", goodsReceiptItemId);
    const receipt = item.goodsReceipt;
    if (item.inspectionComplete || receipt.status !== "PENDING" || receipt.receivedById != null)
      throw new ReceivingConflictError("This item is finalized or managed by the assigned receiving workflow");
    if (data.expectedQuantity !== undefined && data.expectedQuantity !== item.expectedQuantity)
      throw new ReceivingConflictError("Inspection cannot change the expected quantity");
    await verifyReceivingMaster(tx, receipt.ownerId, receipt.warehouseId, [item]);
    return tx.goodsReceiptItem.update({
      where: { id: goodsReceiptItemId },
      data: {
        receivedQuantity: data.receivedQuantity,
        acceptedQuantity: data.acceptedQuantity,
        rejectedQuantity: data.rejectedQuantity,
        damagedQuantity: data.damagedQuantity,
        overReceivedQuantity: data.overReceivedQuantity,
        inspectionComplete: data.inspectionComplete,
        inspectionNotes: data.inspectionNotes,
        damageReason: data.damageReason,
        condition: data.condition ?? "GOOD",
        overReceivedDisposition: data.overReceivedDisposition
      }
    });
  });
}
