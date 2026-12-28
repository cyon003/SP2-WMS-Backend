import { prisma } from "../lib/prisma.js";
import { inspectionInputSchema } from "../validation/receiving.schemas.js";
import { ReceivingNotFoundError } from "./receiving.errors.js";

export async function recordReceivingInspection(goodsReceiptItemId: number, input: unknown) {
  if (!Number.isInteger(goodsReceiptItemId) || goodsReceiptItemId <= 0) {
    throw new Error("goodsReceiptItemId must be a positive integer");
  }
  const data = inspectionInputSchema.parse(input);

  const item = await prisma.goodsReceiptItem.findUnique({ where: { id: goodsReceiptItemId } });
  if (!item) throw new ReceivingNotFoundError("Goods receipt item", goodsReceiptItemId);

  return prisma.goodsReceiptItem.update({
    where: { id: goodsReceiptItemId },
    data: {
      expectedQuantity: data.expectedQuantity,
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
}
