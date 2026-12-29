import "./isolated-database.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { prisma } from "../src/lib/prisma.js";
import { approveInboundRequest, createInboundRequestDraft, rejectInboundRequest, submitInboundRequest } from "../src/services/inbound-request.service.js";
import { createGoodsReceipt } from "../src/services/goods-receipt.service.js";
import { recordReceivingInspection } from "../src/services/receiving-inspection.service.js";
import { requestReceivingDiscrepancyApproval } from "../src/services/receiving-discrepancy-approval.service.js";
import { createNotificationWithRecipients } from "../src/services/notification.service.js";
import { InvalidInboundRequestTransitionError, ReceivingConflictError } from "../src/services/receiving.errors.js";

const unique = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;

after(async () => prisma.$disconnect());

test("receiving services preserve request, inspection, approval, and notification constraints", async () => {
  const tag = unique();
  const userIds: number[] = [];
  const requestIds: number[] = [];
  const productIds: number[] = [];
  let ownerId: number | undefined;
  let warehouseId: number | undefined;
  let receiptId: number | undefined;
  let notificationId: number | undefined;

  try {
    const actor = await prisma.user.create({ data: { fullName: `receiving-${tag}`, email: `receiving-${tag}@example.invalid`, passwordHash: "test" } });
    const recipient = await prisma.user.create({ data: { fullName: `recipient-${tag}`, email: `recipient-${tag}@example.invalid`, passwordHash: "test" } });
    userIds.push(actor.id, recipient.id);
    const owner = await prisma.productOwner.create({ data: { ownerName: `receiving-${tag}` } });
    ownerId = owner.id;
    const warehouse = await prisma.warehouse.create({ data: { warehouseName: `receiving-${tag}` } });
    warehouseId = warehouse.id;
    const product = await prisma.product.create({ data: { ownerId, sku: `receiving-${tag}`, productName: "Receiving test", unit: "each" } });
    productIds.push(product.id);
    const otherProduct = await prisma.product.create({ data: { ownerId, sku: `receiving-other-${tag}`, productName: "Other receiving test", unit: "each" } });
    productIds.push(otherProduct.id);

    const request = await createInboundRequestDraft({
      ownerId,
      warehouseId,
      requestNumber: `IN-${tag}`,
      requestedArrivalDate: new Date("2027-01-05T00:00:00.000Z"),
      items: [{ productId: product.id, expectedQuantity: 8 }]
    }, actor.id);
    requestIds.push(request.id);
    assert.equal(request.status, "DRAFT");
    assert.equal(request.items.length, 1);
    await assert.rejects(approveInboundRequest({ requestId: request.id, actorId: actor.id }), InvalidInboundRequestTransitionError);

    await submitInboundRequest({ requestId: request.id, actorId: actor.id, note: "Submitted in integration test" });
    await approveInboundRequest({ requestId: request.id, actorId: recipient.id, note: "Approved in integration test" });
    const history = await prisma.inboundRequestHistory.findMany({ where: { inboundRequestId: request.id }, orderBy: { createdAt: "asc" } });
    assert.deepEqual(history.map(({ previousStatus, newStatus }) => [previousStatus, newStatus]), [
      ["DRAFT", "SUBMITTED"], ["SUBMITTED", "APPROVED"]
    ]);

    const rejectedRequest = await createInboundRequestDraft({
      ownerId,
      warehouseId,
      requestNumber: `IN-REJECT-${tag}`,
      requestedArrivalDate: new Date("2027-01-06T00:00:00.000Z"),
      items: []
    }, actor.id);
    requestIds.push(rejectedRequest.id);
    await submitInboundRequest({ requestId: rejectedRequest.id, actorId: actor.id });
    await rejectInboundRequest({ requestId: rejectedRequest.id, actorId: recipient.id, rejectionReason: "Test rejection" });
    assert.equal((await prisma.inboundRequestHistory.count({ where: { inboundRequestId: rejectedRequest.id } })), 2);

    const anotherRequest = await createInboundRequestDraft({
      ownerId,
      warehouseId,
      requestNumber: `IN-OTHER-${tag}`,
      requestedArrivalDate: new Date("2027-01-07T00:00:00.000Z"),
      items: [{ productId: product.id, expectedQuantity: 2 }]
    }, actor.id);
    requestIds.push(anotherRequest.id);
    await assert.rejects(createGoodsReceipt({
      ownerId,
      warehouseId,
      referenceNo: `GR-CONFLICT-PROD-${tag}`,
      inboundRequestId: request.id,
      items: [{ productId: otherProduct.id, inboundRequestItemId: request.items[0].id, receivedQuantity: 1 }]
    }, actor.id), ReceivingConflictError);
    await assert.rejects(createGoodsReceipt({
      ownerId,
      warehouseId,
      referenceNo: `GR-CONFLICT-ITEM-${tag}`,
      inboundRequestId: request.id,
      items: [{ productId: product.id, inboundRequestItemId: anotherRequest.items[0].id, receivedQuantity: 1 }]
    }, actor.id), ReceivingConflictError);

    const receipt = await createGoodsReceipt({
      ownerId,
      warehouseId,
      referenceNo: `GR-${tag}`,
      inboundRequestId: request.id,
      items: [{ productId: product.id, inboundRequestItemId: request.items[0].id, receivedQuantity: 5 }]
    }, actor.id);
    receiptId = receipt.id;
    const receiptItem = receipt.items[0];
    assert.equal(receiptItem.expectedQuantity, 8);
    assert.equal(receiptItem.acceptedQuantity, 0);
    assert.equal(receiptItem.inspectionComplete, false);

    await assert.rejects(recordReceivingInspection(receiptItem.id, {
      receivedQuantity: 5, acceptedQuantity: 4, rejectedQuantity: 0, damagedQuantity: 0,
      overReceivedQuantity: 0, inspectionComplete: true
    }));
    await assert.rejects(recordReceivingInspection(receiptItem.id, {
      receivedQuantity: 5, acceptedQuantity: -1, rejectedQuantity: 0, damagedQuantity: 0,
      overReceivedQuantity: 6, inspectionComplete: true
    }));
    await assert.rejects(prisma.$executeRaw`
      UPDATE "Goods_Receipt_Items" SET "accepted_quantity" = -1 WHERE "grn_item_id" = ${receiptItem.id}
    `);
    await assert.rejects(prisma.$executeRaw`
      UPDATE "Goods_Receipt_Items"
      SET "inspection_complete" = true, "received_quantity" = 5,
          "accepted_quantity" = 4, "rejected_quantity" = 0,
          "damaged_quantity" = 0, "over_received_quantity" = 0
      WHERE "grn_item_id" = ${receiptItem.id}
    `);
    const inspected = await recordReceivingInspection(receiptItem.id, {
      receivedQuantity: 5, acceptedQuantity: 3, rejectedQuantity: 1, damagedQuantity: 1, damageReason: "Crushed carton",
      overReceivedQuantity: 0, inspectionComplete: true, inspectionNotes: "Recorded only"
    });
    assert.equal(inspected.inspectionComplete, true);
    await assert.rejects(recordReceivingInspection(receiptItem.id, {
      receivedQuantity: 0, acceptedQuantity: 0, rejectedQuantity: 0,
      damagedQuantity: 0, overReceivedQuantity: 0, inspectionComplete: false
    }), /finalized/);
    assert.equal(await prisma.inventoryBalance.count({ where: { productId: product.id } }), 0);
    assert.equal(await prisma.stockMovement.count({ where: { productId: product.id } }), 0);

    const approvalInput = { goodsReceiptItemId: receiptItem.id, requestType: "test-receiving-discrepancy", reason: "Test only" };
    const [firstApproval, reusedApproval] = await Promise.all([
      requestReceivingDiscrepancyApproval(approvalInput, actor.id),
      requestReceivingDiscrepancyApproval({ ...approvalInput, reason: "Concurrent call" }, recipient.id)
    ]);
    assert.equal(reusedApproval.id, firstApproval.id);
    assert.equal(await prisma.approvalRequest.count({ where: { goodsReceiptItemId: receiptItem.id, status: "PENDING" } }), 1);

    const notification = await createNotificationWithRecipients({
      title: "Test notification",
      message: "Receiving update test",
      notificationType: "RECEIVING_UPDATE",
      source: { goodsReceiptId: receipt.id },
      recipientUserIds: [actor.id, recipient.id]
    });
    notificationId = notification.id;
    assert.equal(notification.recipients.length, 2);
    await assert.rejects(createNotificationWithRecipients({
      title: "Invalid source", message: "Two sources", notificationType: "SYSTEM",
      source: { goodsReceiptId: receipt.id, putawayTaskId: 1 }, recipientUserIds: []
    }));
    await assert.rejects(prisma.$executeRaw`
      INSERT INTO "notifications" ("title", "message", "notification_type")
      VALUES ('invalid source test', 'no source', 'SYSTEM')
    `);
    await assert.rejects(prisma.notificationRecipient.create({
      data: { notificationId: notification.id, userId: actor.id, isRead: false }
    }));
  } finally {
    if (notificationId) {
      await prisma.notificationRecipient.deleteMany({ where: { notificationId } });
      await prisma.notification.delete({ where: { id: notificationId } });
    }
    if (receiptId) {
      const receiptItems = await prisma.goodsReceiptItem.findMany({ where: { grnId: receiptId }, select: { id: true } });
      const itemIds = receiptItems.map(({ id }) => id);
      if (itemIds.length) await prisma.approvalRequest.deleteMany({ where: { goodsReceiptItemId: { in: itemIds } } });
      await prisma.goodsReceiptItem.deleteMany({ where: { grnId: receiptId } });
      await prisma.goodsReceipt.delete({ where: { id: receiptId } });
    }
    if (requestIds.length) {
      await prisma.inboundRequestHistory.deleteMany({ where: { inboundRequestId: { in: requestIds } } });
      await prisma.inboundRequestItem.deleteMany({ where: { inboundRequestId: { in: requestIds } } });
      await prisma.inboundRequest.deleteMany({ where: { id: { in: requestIds } } });
    }
    if (productIds.length) await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    if (ownerId) await prisma.productOwner.delete({ where: { id: ownerId } });
    if (warehouseId) await prisma.warehouse.delete({ where: { id: warehouseId } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
