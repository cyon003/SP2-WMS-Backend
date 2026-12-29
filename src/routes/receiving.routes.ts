import { Router } from "express";
import type { AuthService } from "../auth/service.js";
import { authenticate } from "../middleware/authenticate.js";
import { requirePermission } from "../middleware/require-permission.js";
import {
  approveInboundRequestController, createGoodsReceiptController, createInboundRequestController,
  getGoodsReceiptController, getInboundRequestController, getReceivingInspectionController,
  inboundRequestHistoryController, listGoodsReceiptsController, listInboundRequestsController,
  listReceivingApprovalsController, recordReceivingInspectionController, rejectInboundRequestController,
  submitInboundRequestController, updateInboundRequestController
} from "../controllers/receiving.controller.js";

export function receivingRouter(auth: AuthService) {
  const router = Router();
  router.get("/", (_req, res) => res.sendStatus(404));
  router.use(authenticate(auth));
  router.get("/inbound-requests", requirePermission("receiving.read"), listInboundRequestsController);
  router.post("/inbound-requests", requirePermission("receiving.create"), createInboundRequestController);
  router.get("/inbound-requests/:requestId", requirePermission("receiving.read"), getInboundRequestController);
  router.patch("/inbound-requests/:requestId", requirePermission("receiving.create"), updateInboundRequestController);
  router.get("/inbound-requests/:requestId/history", requirePermission("receiving.read"), inboundRequestHistoryController);
  router.post("/inbound-requests/:requestId/submit", requirePermission("receiving.create"), submitInboundRequestController);
  router.post("/inbound-requests/:requestId/approve", requirePermission("receiving.approve"), approveInboundRequestController);
  router.post("/inbound-requests/:requestId/reject", requirePermission("receiving.approve"), rejectInboundRequestController);
  router.get("/goods-receipts", requirePermission("receiving.read"), listGoodsReceiptsController);
  router.post("/goods-receipts", requirePermission("receiving.create"), createGoodsReceiptController);
  router.get("/goods-receipts/:receiptId", requirePermission("receiving.read"), getGoodsReceiptController);
  router.get("/goods-receipts/:receiptId/items/:itemId", requirePermission("receiving.read"), getReceivingInspectionController);
  router.put("/goods-receipts/:receiptId/items/:itemId/inspection", requirePermission("receiving.create"), recordReceivingInspectionController);
  router.get("/approvals", requirePermission("receiving.read"), listReceivingApprovalsController);
  return router;
}
