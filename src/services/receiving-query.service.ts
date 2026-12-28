import { prisma } from "../lib/prisma.js";
import { ReceivingNotFoundError } from "./receiving.errors.js";

type PageInput = { page: number; pageSize: number };
function pageResult<T>(items: T[], total: number, page: PageInput) {
  return { items, page: page.page, pageSize: page.pageSize, total, totalPages: Math.ceil(total / page.pageSize) };
}

export async function listInboundRequests(ownerIds: number[], filters: PageInput & { ownerId?: number; status?: string; requestNumber?: string }) {
  const where = {
    ownerId: { in: ownerIds },
    ...(filters.ownerId === undefined ? {} : { ownerId: filters.ownerId }),
    ...(filters.status ? { status: filters.status as never } : {}),
    ...(filters.requestNumber ? { requestNumber: { contains: filters.requestNumber, mode: "insensitive" as const } } : {})
  };
  const [items, total] = await Promise.all([
    prisma.inboundRequest.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (filters.page - 1) * filters.pageSize, take: filters.pageSize,
      include: { owner: { select: { id: true, ownerName: true } }, warehouse: { select: { id: true, warehouseName: true } }, _count: { select: { items: true } } } }),
    prisma.inboundRequest.count({ where })
  ]);
  return pageResult(items, total, filters);
}

export async function getInboundRequest(requestId: number, ownerIds: number[]) {
  const item = await prisma.inboundRequest.findFirst({ where: { id: requestId, ownerId: { in: ownerIds } }, include: {
    owner: { select: { id: true, ownerName: true } }, warehouse: { select: { id: true, warehouseName: true } },
    items: { include: { product: { select: { id: true, sku: true, productName: true, unit: true } } } }
  } });
  if (!item) throw new ReceivingNotFoundError("Inbound request", requestId);
  return item;
}

export async function listInboundRequestHistory(requestId: number, ownerIds: number[], page: PageInput) {
  const request = await prisma.inboundRequest.findFirst({ where: { id: requestId, ownerId: { in: ownerIds } }, select: { id: true } });
  if (!request) throw new ReceivingNotFoundError("Inbound request", requestId);
  const where = { inboundRequestId: requestId };
  const [items, total] = await Promise.all([
    prisma.inboundRequestHistory.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page.page - 1) * page.pageSize, take: page.pageSize, include: { changedBy: { select: { id: true, fullName: true } } } }),
    prisma.inboundRequestHistory.count({ where })
  ]);
  return pageResult(items, total, page);
}

export async function listGoodsReceipts(ownerIds: number[], filters: PageInput & { ownerId?: number; inboundRequestId?: number; status?: string; referenceNo?: string; productId?: number }) {
  const where = {
    ownerId: { in: ownerIds },
    ...(filters.ownerId === undefined ? {} : { ownerId: filters.ownerId }),
    ...(filters.inboundRequestId ? { inboundRequestId: filters.inboundRequestId } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.referenceNo ? { referenceNo: { contains: filters.referenceNo, mode: "insensitive" as const } } : {}),
    ...(filters.productId ? { items: { some: { productId: filters.productId } } } : {})
  };
  const [items, total] = await Promise.all([
    prisma.goodsReceipt.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (filters.page - 1) * filters.pageSize, take: filters.pageSize,
      include: { owner: { select: { id: true, ownerName: true } }, inboundRequest: { select: { id: true, requestNumber: true, status: true } }, _count: { select: { items: true } } } }),
    prisma.goodsReceipt.count({ where })
  ]);
  return pageResult(items, total, filters);
}

export async function getGoodsReceipt(receiptId: number, ownerIds: number[]) {
  const item = await prisma.goodsReceipt.findFirst({ where: { id: receiptId, ownerId: { in: ownerIds } }, include: {
    owner: { select: { id: true, ownerName: true } }, inboundRequest: { select: { id: true, requestNumber: true, status: true } },
    items: { include: { product: { select: { id: true, sku: true, productName: true, unit: true } } } }
  } });
  if (!item) throw new ReceivingNotFoundError("Goods receipt", receiptId);
  return item;
}

export async function getReceivingInspection(receiptId: number, itemId: number, ownerIds: number[]) {
  const item = await prisma.goodsReceiptItem.findFirst({ where: { id: itemId, grnId: receiptId, goodsReceipt: { ownerId: { in: ownerIds } } }, select: {
    id: true, grnId: true, productId: true, lotId: true, expectedQuantity: true, receivedQuantity: true,
    acceptedQuantity: true, rejectedQuantity: true, damagedQuantity: true, overReceivedQuantity: true,
    inspectionComplete: true, inspectionNotes: true, damageReason: true, condition: true,
    overReceivedDisposition: true, inboundRequestItemId: true
  } });
  if (!item) throw new ReceivingNotFoundError("Goods receipt item", itemId);
  return item;
}

export async function listReceivingDiscrepancyApprovals(ownerIds: number[], filters: PageInput & { ownerId?: number; status?: string; goodsReceiptItemId?: number }) {
  const where = {
    goodsReceiptItemId: filters.goodsReceiptItemId ?? { not: null },
    ...(filters.status ? { status: filters.status } : {}),
    discrepancyItem: { is: { goodsReceipt: { is: { ownerId: filters.ownerId ?? { in: ownerIds } } } } }
  };
  const [items, total] = await Promise.all([
    prisma.approvalRequest.findMany({ where, orderBy: [{ requestedAt: "desc" }, { id: "desc" }], skip: (filters.page - 1) * filters.pageSize, take: filters.pageSize,
      select: { id: true, requestedById: true, approvedById: true, requestType: true, referenceId: true, reason: true, status: true, requestedAt: true, approvedAt: true,
        requestedBy: { select: { id: true, fullName: true } }, approvedBy: { select: { id: true, fullName: true } }, discrepancyItem: { select: { id: true, grnId: true, productId: true, expectedQuantity: true, receivedQuantity: true, inspectionComplete: true, goodsReceipt: { select: { id: true, ownerId: true, referenceNo: true } } } } } }),
    prisma.approvalRequest.count({ where })
  ]);
  return pageResult(items.map(({ discrepancyItem, ...rest }) => ({ ...rest, goodsReceiptItem: discrepancyItem })), total, filters);
}

function notificationView(item: { recipients: { isRead: boolean; readAt: Date | null }[] } & Record<string, unknown>) {
  const { recipients, ...notification } = item;
  return { ...notification, isRead: recipients[0]?.isRead ?? false, readAt: recipients[0]?.readAt ?? null };
}

export async function listUserNotifications(userId: number, filters: PageInput & { unreadOnly?: boolean }) {
  const where = { recipients: { some: { userId, ...(filters.unreadOnly ? { isRead: false } : {}) } } };
  const [items, total] = await Promise.all([
    prisma.notification.findMany({ where, orderBy: [{ id: "desc" }], skip: (filters.page - 1) * filters.pageSize, take: filters.pageSize,
      include: { recipients: { where: { userId }, select: { isRead: true, readAt: true }, take: 1 } } }),
    prisma.notification.count({ where })
  ]);
  return pageResult(items.map(notificationView), total, filters);
}

export async function getUserNotification(userId: number, notificationId: number) {
  const item = await prisma.notification.findFirst({ where: { id: notificationId, recipients: { some: { userId } } }, include: { recipients: { where: { userId }, select: { isRead: true, readAt: true }, take: 1 } } });
  if (!item) throw new ReceivingNotFoundError("Notification", notificationId);
  return notificationView(item);
}

export async function markUserNotificationRead(userId: number, notificationId: number) {
  const updated = await prisma.notificationRecipient.updateMany({ where: { userId, notificationId }, data: { isRead: true, readAt: new Date() } });
  if (!updated.count) throw new ReceivingNotFoundError("Notification", notificationId);
  return getUserNotification(userId, notificationId);
}

export async function markAllUserNotificationsRead(userId: number) {
  const result = await prisma.notificationRecipient.updateMany({ where: { userId, isRead: false }, data: { isRead: true, readAt: new Date() } });
  return { updatedCount: result.count };
}
