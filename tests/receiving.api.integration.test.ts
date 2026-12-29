import assert from "node:assert/strict";
import { after, test } from "node:test";
import app from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { digest, hashPassword } from "../src/auth/security.js";
import { createNotificationWithRecipients } from "../src/services/notification.service.js";
import { requestReceivingDiscrepancyApproval } from "../src/services/receiving-discrepancy-approval.service.js";

const unique = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const origin = process.env.FRONTEND_URL || "http://localhost:5173";
async function request(base: string, path: string, token?: string, method = "GET", body?: unknown) {
  return fetch(`${base}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), origin }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

after(async () => prisma.$disconnect());

test("mounted receiving and notification APIs enforce auth, RBAC, ownership and payload constraints", async () => {
  const tag = unique();
  const password = "Receiving-API-Test-Password-9!";
  const emailA = `receiving-api-a-${tag}@example.invalid`;
  const emailB = `receiving-api-b-${tag}@example.invalid`;
  const emailC = `receiving-api-c-${tag}@example.invalid`;
  const ownerIds: number[] = [];
  const warehouseIds: number[] = [];
  const productIds: number[] = [];
  const userIds: number[] = [];
  const roleIds: number[] = [];
  const inboundIds: number[] = [];
  const receiptIds: number[] = [];
  const notificationIds: number[] = [];
  const approvalIds: number[] = [];
  let server: ReturnType<typeof app.listen> | undefined;
  let observedIp: string | undefined;
  try {
    const [ownerA, ownerB] = await Promise.all([
      prisma.productOwner.create({ data: { ownerName: `receiving-api-owner-a-${tag}` } }),
      prisma.productOwner.create({ data: { ownerName: `receiving-api-owner-b-${tag}` } })
    ]);
    ownerIds.push(ownerA.id, ownerB.id);
    const [warehouseA, warehouseB] = await Promise.all([
      prisma.warehouse.create({ data: { warehouseName: `receiving-api-warehouse-a-${tag}` } }),
      prisma.warehouse.create({ data: { warehouseName: `receiving-api-warehouse-b-${tag}` } })
    ]);
    warehouseIds.push(warehouseA.id, warehouseB.id);
    const [productA, productB] = await Promise.all([
      prisma.product.create({ data: { ownerId: ownerA.id, sku: `receiving-api-a-${tag}`, productName: "API Product A", unit: "each" } }),
      prisma.product.create({ data: { ownerId: ownerB.id, sku: `receiving-api-b-${tag}`, productName: "API Product B", unit: "each" } })
    ]);
    productIds.push(productA.id, productB.id);

    for (const permissionName of ["receiving.read", "receiving.create", "receiving.approve"]) {
      await prisma.permission.upsert({ where: { permissionName }, create: { permissionName }, update: {} });
    }
    const [fullRole, readRole, emptyRole] = await Promise.all([
      prisma.role.create({ data: { roleName: `RECEIVING_API_FULL_${tag}` } }),
      prisma.role.create({ data: { roleName: `RECEIVING_API_READ_${tag}` } }),
      prisma.role.create({ data: { roleName: `RECEIVING_API_EMPTY_${tag}` } })
    ]);
    roleIds.push(fullRole.id, readRole.id, emptyRole.id);
    const permissions = await prisma.permission.findMany({ where: { permissionName: { in: ["receiving.read", "receiving.create", "receiving.approve"] } } });
    await prisma.rolePermission.createMany({ data: permissions.map((permission) => ({ roleId: fullRole.id, permissionId: permission.id })) });
    const readPermission = permissions.find((permission) => permission.permissionName === "receiving.read")!;
    await prisma.rolePermission.create({ data: { roleId: readRole.id, permissionId: readPermission.id } });

    const passwordHash = await hashPassword(password);
    const [userA, userB, userC] = await Promise.all([
      prisma.user.create({ data: { fullName: "Receiving API Full User", email: emailA, passwordHash, userRoles: { create: { roleId: fullRole.id } }, productOwnerAssignments: { createMany: { data: [{ ownerId: ownerA.id }, { ownerId: ownerB.id }] } } } }),
      prisma.user.create({ data: { fullName: "Receiving API Read User", email: emailB, passwordHash, userRoles: { create: { roleId: readRole.id } }, productOwnerAssignments: { create: { ownerId: ownerB.id } } } }),
      prisma.user.create({ data: { fullName: "Receiving API Empty User", email: emailC, passwordHash, userRoles: { create: { roleId: emptyRole.id } }, productOwnerAssignments: { create: { ownerId: ownerA.id } } } })
    ]);
    userIds.push(userA.id, userB.id, userC.id);

    server = app.listen(0);
    server.on("connection", (socket) => { observedIp = socket.remoteAddress; });
    await new Promise<void>((resolve) => server?.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    await fetch(`${base}/api/health`);
    if (observedIp) {
      try {
        await prisma.authRateLimit.deleteMany({ where: { key: digest(`login-ip:${observedIp}`) } });
      } catch (cleanupError) {
        console.error("pre-test login-ip rateLimit cleanup failed:", cleanupError);
      }
    }
    const origin = process.env.AUTH_ALLOWED_ORIGINS?.split(",")[0]?.trim() || process.env.FRONTEND_URL || "http://localhost:5173";
    const login = async (email: string) => {
      const response = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-siamhub-client": "web", origin },
        body: JSON.stringify({ email, password, remember: false }),
      });
      assert.equal(response.status, 200);
      return (await response.json() as { accessToken: string }).accessToken;
    };
    const tokenA = await login(emailA);
    const tokenB = await login(emailB);
    const tokenC = await login(emailC);

    assert.equal((await request(base, "/api/receiving/inbound-requests")).status, 401);
    assert.equal((await request(base, "/api/receiving/inbound-requests", tokenC)).status, 403);
    const deniedOwnerFilter = await request(base, `/api/receiving/inbound-requests?ownerId=${ownerA.id}`, tokenB);
    assert.equal(deniedOwnerFilter.status, 403);

    const createdResponse = await request(base, "/api/receiving/inbound-requests", tokenA, "POST", {
      ownerId: ownerA.id, warehouseId: warehouseA.id, requestNumber: `IN-API-${tag}`,
      requestedArrivalDate: "2027-01-05", items: [{ productId: productA.id, expectedQuantity: 4 }]
    });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json() as { id: number; items: { id: number }[] };
    inboundIds.push(created.id);
    assert.equal(created.items.length, 1);
    const invalidCreate = await request(base, "/api/receiving/inbound-requests", tokenA, "POST", {
      ownerId: ownerA.id, warehouseId: warehouseA.id, requestNumber: `IN-BAD-${tag}`,
      requestedArrivalDate: "2027-01-05", items: [{ productId: productB.id, expectedQuantity: 1 }]
    });
    assert.equal(invalidCreate.status, 409);
    const invalidPayload = await request(base, "/api/receiving/inbound-requests", tokenA, "POST", { ownerId: ownerA.id });
    assert.equal(invalidPayload.status, 400);

    const draftUpdate = await request(base, `/api/receiving/inbound-requests/${created.id}`, tokenA, "PATCH", {
      requestNumber: `IN-API-UPDATED-${tag}`, items: [{ productId: productA.id, expectedQuantity: 5 }, { productId: productA.id, expectedQuantity: 2 }]
    });
    assert.equal(draftUpdate.status, 200);
    const updatedRequest = await draftUpdate.json() as { items: unknown[]; requestNumber: string };
    assert.equal(updatedRequest.items.length, 2);
    assert.equal(updatedRequest.requestNumber, `IN-API-UPDATED-${tag}`);
    assert.equal((await request(base, `/api/receiving/inbound-requests/${created.id}`, tokenB)).status, 404);

    assert.equal((await request(base, `/api/receiving/inbound-requests/${created.id}/approve`, tokenA, "POST", {})).status, 409);
    assert.equal((await request(base, `/api/receiving/inbound-requests/${created.id}/submit`, tokenA, "POST", { note: "Submitted via API" })).status, 200);
    const editSubmitted = await request(base, `/api/receiving/inbound-requests/${created.id}`, tokenA, "PATCH", { requestNumber: "not allowed" });
    assert.equal(editSubmitted.status, 409);
    assert.equal((await request(base, `/api/receiving/inbound-requests/${created.id}/approve`, tokenA, "POST", { note: "Approved via API" })).status, 200);
    const history = await request(base, `/api/receiving/inbound-requests/${created.id}/history?page=1&pageSize=1`, tokenA);
    assert.equal(history.status, 200);
    const historyPage = await history.json() as { total: number; items: unknown[]; totalPages: number };
    assert.equal(historyPage.total, 2);
    assert.equal(historyPage.items.length, 1);
    assert.equal(historyPage.totalPages, 2);
    assert.equal((await request(base, "/api/receiving/inbound-requests?page=0", tokenA)).status, 400);

    const ownerMismatch = await request(base, "/api/receiving/goods-receipts", tokenA, "POST", {
      ownerId: ownerB.id, warehouseId: warehouseB.id, inboundRequestId: created.id, referenceNo: `GR-OWNER-MISMATCH-${tag}`, items: [{ productId: productB.id, expectedQuantity: 1, receivedQuantity: 1 }]
    });
    assert.equal(ownerMismatch.status, 409);
    const productMismatch = await request(base, "/api/receiving/goods-receipts", tokenA, "POST", {
      ownerId: ownerA.id, warehouseId: warehouseA.id, referenceNo: `GR-PROD-MISMATCH-${tag}`, items: [{ productId: productB.id, expectedQuantity: 1, receivedQuantity: 1 }]
    });
    assert.equal(productMismatch.status, 409);
    const receiptResponse = await request(base, "/api/receiving/goods-receipts", tokenA, "POST", {
      ownerId: ownerA.id, warehouseId: warehouseA.id, inboundRequestId: created.id, referenceNo: `GR-API-${tag}`,
      items: [{ productId: productA.id, inboundRequestItemId: updatedRequest.items[0] && (await prisma.inboundRequestItem.findFirstOrThrow({ where: { inboundRequestId: created.id }, orderBy: { id: "asc" } })).id, expectedQuantity: 5, receivedQuantity: 4 }]
    });
    assert.equal(receiptResponse.status, 201);
    const receipt = await receiptResponse.json() as { id: number; items: { id: number }[] };
    receiptIds.push(receipt.id);
    assert.equal(receipt.items.length, 1);
    assert.equal((await request(base, `/api/receiving/goods-receipts/${receipt.id}`, tokenB)).status, 404);
    assert.equal((await request(base, `/api/receiving/goods-receipts?productId=${productA.id}&pageSize=1`, tokenA)).status, 200);
    assert.equal((await request(base, `/api/receiving/goods-receipts?ownerId=${ownerA.id}`, tokenB)).status, 403);

    const receiptItemId = receipt.items[0].id;
    const invalidInspection = await request(base, `/api/receiving/goods-receipts/${receipt.id}/items/${receiptItemId}/inspection`, tokenA, "PUT", {
      receivedQuantity: 4, acceptedQuantity: 3, rejectedQuantity: 0, damagedQuantity: 0, overReceivedQuantity: 0, inspectionComplete: true
    });
    assert.equal(invalidInspection.status, 400);
    const negativeInspection = await request(base, `/api/receiving/goods-receipts/${receipt.id}/items/${receiptItemId}/inspection`, tokenA, "PUT", {
      receivedQuantity: -1, acceptedQuantity: 0, rejectedQuantity: 0, damagedQuantity: 0, overReceivedQuantity: 0, inspectionComplete: false
    });
    assert.equal(negativeInspection.status, 400);
    const inspectionResponse = await request(base, `/api/receiving/goods-receipts/${receipt.id}/items/${receiptItemId}/inspection`, tokenA, "PUT", {
      receivedQuantity: 4, acceptedQuantity: 2, rejectedQuantity: 1, damagedQuantity: 1, overReceivedQuantity: 0, inspectionComplete: true, inspectionNotes: "API inspected"
    });
    assert.equal(inspectionResponse.status, 200);
    assert.equal((await request(base, `/api/receiving/goods-receipts/${receipt.id}/items/${receiptItemId}`, tokenA)).status, 200);
    assert.equal(await prisma.inventoryBalance.count({ where: { productId: productA.id } }), 0);
    assert.equal(await prisma.stockMovement.count({ where: { productId: productA.id } }), 0);

    const approval = await requestReceivingDiscrepancyApproval({ goodsReceiptItemId: receiptItemId, requestType: `api-test-${tag}`, reason: "API test" }, userA.id);
    approvalIds.push(approval.id);
    const approvals = await request(base, `/api/receiving/approvals?ownerId=${ownerA.id}&status=PENDING`, tokenA);
    assert.equal(approvals.status, 200);
    assert.equal(((await approvals.json() as { items: unknown[] }).items).length, 1);
    assert.equal((await request(base, `/api/receiving/approvals?ownerId=${ownerA.id}`, tokenB)).status, 403);

    const notificationA = await createNotificationWithRecipients({ title: "For A", message: "Private A", notificationType: "RECEIVING_UPDATE", source: { goodsReceiptId: receipt.id }, recipientUserIds: [userA.id] });
    const notificationB = await createNotificationWithRecipients({ title: "For B", message: "Private B", notificationType: "RECEIVING_UPDATE", source: { goodsReceiptId: receipt.id }, recipientUserIds: [userB.id] });
    notificationIds.push(notificationA.id, notificationB.id);
    const ownNotifications = await request(base, "/api/notifications?unreadOnly=true&page=1&pageSize=1", tokenA);
    assert.equal(ownNotifications.status, 200);
    const notificationPage = await ownNotifications.json() as { items: { id: number; isRead: boolean }[]; total: number };
    assert.equal(notificationPage.total, 1);
    assert.equal(notificationPage.items[0].id, notificationA.id);
    assert.equal((await request(base, `/api/notifications/${notificationB.id}`, tokenA)).status, 404);
    assert.equal((await request(base, `/api/notifications/${notificationA.id}/read`, tokenA, "PATCH", {})).status, 200);
    assert.equal((await prisma.notificationRecipient.findFirstOrThrow({ where: { notificationId: notificationA.id, userId: userA.id } })).isRead, true);
    assert.equal((await prisma.notificationRecipient.findFirstOrThrow({ where: { notificationId: notificationB.id, userId: userB.id } })).isRead, false);
    assert.equal((await request(base, "/api/notifications/read-all", tokenB, "PATCH", {})).status, 200);
    assert.equal((await prisma.notificationRecipient.findFirstOrThrow({ where: { notificationId: notificationB.id, userId: userB.id } })).isRead, true);
  } finally {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (observedIp) {
      try {
        await prisma.authRateLimit.deleteMany({
          where: { key: { in: [digest(`login-ip:${observedIp}`), ...[emailA, emailB, emailC].map((item) => digest(`login-email:${item}`))] } },
        });
      } catch (cleanupError) {
        console.error("login rateLimit cleanup failed:", cleanupError);
      }
    }
    if (notificationIds.length) {
      await prisma.notificationRecipient.deleteMany({ where: { notificationId: { in: notificationIds } } });
      await prisma.notification.deleteMany({ where: { id: { in: notificationIds } } });
    }
    if (approvalIds.length) await prisma.approvalRequest.deleteMany({ where: { id: { in: approvalIds } } });
    for (const receiptId of receiptIds) {
      await prisma.goodsReceiptItem.deleteMany({ where: { grnId: receiptId } });
      await prisma.goodsReceipt.delete({ where: { id: receiptId } });
    }
    if (inboundIds.length) {
      await prisma.inboundRequestHistory.deleteMany({ where: { inboundRequestId: { in: inboundIds } } });
      await prisma.inboundRequestItem.deleteMany({ where: { inboundRequestId: { in: inboundIds } } });
      await prisma.inboundRequest.deleteMany({ where: { id: { in: inboundIds } } });
    }
    if (userIds.length) {
      try {
        await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } });
      } catch (cleanupError) {
        console.error("authSession cleanup failed:", cleanupError);
      }
      try {
        await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
      } catch (cleanupError) {
        console.error("auditLog cleanup failed:", cleanupError);
      }
      try {
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      } catch (cleanupError) {
        console.error("user cleanup failed:", cleanupError);
      }
    }
    if (roleIds.length) await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
    if (productIds.length) await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    if (ownerIds.length) await prisma.productOwner.deleteMany({ where: { id: { in: ownerIds } } });
    if (warehouseIds.length) await prisma.warehouse.deleteMany({ where: { id: { in: warehouseIds } } });
  }
});
