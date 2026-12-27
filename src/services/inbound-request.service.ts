import { InboundRequestStatus } from "../generated/prisma/enums.js";
import { prisma } from "../lib/prisma.js";
import { InvalidInboundRequestTransitionError, ReceivingConflictError, ReceivingNotFoundError } from "./receiving.errors.js";
import { createInboundRequestSchema, inboundTransitionSchema, updateInboundRequestDraftSchema } from "../validation/receiving.schemas.js";

export async function createInboundRequestDraft(input: unknown, actorId: number) {
  const data = createInboundRequestSchema.parse(input);
  const actor = inboundTransitionSchema.shape.actorId.parse(actorId);

  return prisma.$transaction(async (tx) => {
    const productIds = [...new Set(data.items.map((item) => item.productId))];
    const products = await tx.product.findMany({ where: { id: { in: productIds }, ownerId: data.ownerId }, select: { id: true } });
    if (products.length !== productIds.length) throw new ReceivingConflictError("Every inbound request product must belong to the selected owner");
    return tx.inboundRequest.create({
      data: {
        ownerId: data.ownerId,
        warehouseId: data.warehouseId,
        requestNumber: data.requestNumber,
        requestedArrivalDate: data.requestedArrivalDate,
        submittedById: actor,
        items: { create: data.items }
      },
      include: { items: true }
    });
  });
}

export async function updateInboundRequestDraft(requestId: number, input: unknown) {
  const id = inboundTransitionSchema.shape.requestId.parse(requestId);
  const data = updateInboundRequestDraftSchema.parse(input);
  return prisma.$transaction(async (tx) => {
    const current = await tx.inboundRequest.findUnique({
      where: { id },
      include: { items: { select: { id: true, productId: true, expectedQuantity: true, goodsReceiptItems: { select: { id: true } } } } }
    });
    if (!current) throw new ReceivingNotFoundError("Inbound request", id);
    if (current.status !== InboundRequestStatus.DRAFT) throw new ReceivingConflictError("Only draft inbound requests can be edited");
    const ownerId = data.ownerId ?? current.ownerId;
    const effectiveProductIds = data.items?.map((item) => item.productId) ?? (ownerId === current.ownerId ? [] : current.items.map((item) => item.productId));
    if (effectiveProductIds.length) {
      const productIds = [...new Set(effectiveProductIds)];
      const products = await tx.product.findMany({ where: { id: { in: productIds }, ownerId }, select: { id: true } });
      if (products.length !== productIds.length) throw new ReceivingConflictError("Every inbound request product must belong to the selected owner");
    }
    const sameLines = data.items === undefined || (current.items.length === data.items.length && current.items.every((item, index) => item.productId === data.items![index].productId && item.expectedQuantity === data.items![index].expectedQuantity));
    if (data.items) {
      if (!sameLines && current.items.some((item) => item.goodsReceiptItems.length > 0)) throw new ReceivingConflictError("Draft lines linked to goods receipt items cannot be replaced");
    }
    const updated = await tx.inboundRequest.updateMany({ where: { id, status: InboundRequestStatus.DRAFT }, data: {
      ownerId: data.ownerId, warehouseId: data.warehouseId, requestNumber: data.requestNumber, requestedArrivalDate: data.requestedArrivalDate
    } });
    if (updated.count !== 1) throw new ReceivingConflictError("Inbound request changed while it was being edited");
    if (data.items && !sameLines) {
      await tx.inboundRequestItem.deleteMany({ where: { inboundRequestId: id } });
      await tx.inboundRequestItem.createMany({ data: data.items.map((item) => ({ inboundRequestId: id, productId: item.productId, expectedQuantity: item.expectedQuantity })) });
    }
    return tx.inboundRequest.findUniqueOrThrow({ where: { id }, include: { items: true } });
  });
}

async function changeInboundRequestStatus(input: {
  requestId: number;
  actorId: number;
  nextStatus: InboundRequestStatus;
  note?: string;
  rejectionReason?: string;
}) {
  const transition = inboundTransitionSchema.parse(input);

  return prisma.$transaction(async (tx) => {
    const current = await tx.inboundRequest.findUnique({ where: { id: transition.requestId } });
    if (!current) throw new ReceivingNotFoundError("Inbound request", transition.requestId);

    const allowed: Partial<Record<InboundRequestStatus, InboundRequestStatus[]>> = {
      [InboundRequestStatus.DRAFT]: [InboundRequestStatus.SUBMITTED],
      [InboundRequestStatus.SUBMITTED]: [InboundRequestStatus.APPROVED, InboundRequestStatus.REJECTED]
    };
    if (!allowed[current.status]?.includes(input.nextStatus)) {
      throw new InvalidInboundRequestTransitionError(current.status, input.nextStatus);
    }

    const updated = await tx.inboundRequest.updateMany({
      where: { id: current.id, status: current.status },
      data: {
        status: input.nextStatus,
        submittedAt: input.nextStatus === InboundRequestStatus.SUBMITTED ? new Date() : undefined,
        rejectionReason: input.nextStatus === InboundRequestStatus.REJECTED ? input.rejectionReason ?? null : undefined
      }
    });
    if (updated.count !== 1) {
      throw new InvalidInboundRequestTransitionError(current.status, input.nextStatus);
    }

    await tx.inboundRequestHistory.create({
      data: {
        inboundRequestId: current.id,
        previousStatus: current.status,
        newStatus: input.nextStatus,
        changedById: transition.actorId,
        note: input.note
      }
    });

    return tx.inboundRequest.findUniqueOrThrow({ where: { id: current.id }, include: { items: true } });
  });
}

export function submitInboundRequest(input: { requestId: number; actorId: number; note?: string }) {
  return changeInboundRequestStatus({ ...input, nextStatus: InboundRequestStatus.SUBMITTED });
}

export function approveInboundRequest(input: { requestId: number; actorId: number; note?: string }) {
  return changeInboundRequestStatus({ ...input, nextStatus: InboundRequestStatus.APPROVED });
}

export function rejectInboundRequest(input: {
  requestId: number;
  actorId: number;
  rejectionReason?: string;
  note?: string;
}) {
  return changeInboundRequestStatus({ ...input, nextStatus: InboundRequestStatus.REJECTED });
}
