import { prisma } from "../lib/prisma.js";
import { createGoodsReceiptSchema } from "../validation/receiving.schemas.js";
import { ReceivingConflictError, ReceivingNotFoundError } from "./receiving.errors.js";

export async function createGoodsReceipt(input: unknown, actorId: number) {
  const data = createGoodsReceiptSchema.parse(input);
  if (!Number.isInteger(actorId) || actorId <= 0) throw new Error("actorId must be a positive integer");

  return prisma.$transaction(async (tx) => {
    if (data.inboundRequestId) {
      const request = await tx.inboundRequest.findUnique({ where: { id: data.inboundRequestId }, select: { id: true, ownerId: true } });
      if (!request) throw new ReceivingNotFoundError("Inbound request", data.inboundRequestId);
      if (request.ownerId !== data.ownerId) throw new ReceivingConflictError("Goods receipt owner must match its inbound request owner");
    }

    const productIds = [...new Set(data.items.map((item) => item.productId))];
    const ownedProducts = await tx.product.findMany({ where: { id: { in: productIds }, ownerId: data.ownerId }, select: { id: true } });
    if (ownedProducts.length !== productIds.length) throw new ReceivingConflictError("Every goods receipt product must belong to the selected owner");

    const receiptItems = [];
    for (const item of data.items) {
      if (item.inboundRequestItemId && !data.inboundRequestId) {
        throw new ReceivingConflictError("An inbound request item requires an inbound request on the receipt");
      }

      let expectedQuantity = item.expectedQuantity;
      if (item.inboundRequestItemId) {
        const requestItem = await tx.inboundRequestItem.findUnique({
          where: { id: item.inboundRequestItemId }
        });
        if (!requestItem) throw new ReceivingNotFoundError("Inbound request item", item.inboundRequestItemId);
        if (requestItem.inboundRequestId !== data.inboundRequestId) {
          throw new ReceivingConflictError("Inbound request item does not belong to the receipt's inbound request");
        }
        if (requestItem.productId !== item.productId) {
          throw new ReceivingConflictError("Inbound request item product does not match the receipt item product");
        }
        if (expectedQuantity !== undefined && expectedQuantity !== requestItem.expectedQuantity) {
          throw new ReceivingConflictError("Receipt expectedQuantity does not match the linked inbound request item");
        }
        expectedQuantity = requestItem.expectedQuantity;
      }
      if (expectedQuantity === undefined) {
        throw new ReceivingConflictError("expectedQuantity is required when a receipt item has no linked inbound request item");
      }

      receiptItems.push({
        productId: item.productId,
        lotId: item.lotId,
        inboundRequestItemId: item.inboundRequestItemId,
        expectedQuantity,
        receivedQuantity: item.receivedQuantity
      });
    }

    return tx.goodsReceipt.create({
      data: {
        ownerId: data.ownerId,
        warehouseId: data.warehouseId,
        createdById: actorId,
        inboundRequestId: data.inboundRequestId,
        referenceNo: data.referenceNo,
        receivedAt: data.receivedAt,
        items: { create: receiptItems }
      },
      include: { items: true }
    });
  });
}
