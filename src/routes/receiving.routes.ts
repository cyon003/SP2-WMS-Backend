import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";
import { requirePermission } from "../middleware/require-permission.js";
import {
  approveInboundRequestController, createGoodsReceiptController, createInboundRequestController,
  getGoodsReceiptController, getInboundRequestController, getReceivingInspectionController,
  inboundRequestHistoryController, listGoodsReceiptsController, listInboundRequestsController,
  listReceivingApprovalsController, recordReceivingInspectionController, rejectInboundRequestController,
  submitInboundRequestController, updateInboundRequestController
} from "../controllers/receiving.controller.js";

export const receivingRouter = Router();
receivingRouter.use(authenticate);

receivingRouter.get("/inbound-requests", requirePermission("receiving.read"), listInboundRequestsController);
receivingRouter.post("/inbound-requests", requirePermission("receiving.create"), createInboundRequestController);
receivingRouter.get("/inbound-requests/:requestId", requirePermission("receiving.read"), getInboundRequestController);
receivingRouter.patch("/inbound-requests/:requestId", requirePermission("receiving.create"), updateInboundRequestController);
receivingRouter.get("/inbound-requests/:requestId/history", requirePermission("receiving.read"), inboundRequestHistoryController);
receivingRouter.post("/inbound-requests/:requestId/submit", requirePermission("receiving.create"), submitInboundRequestController);
receivingRouter.post("/inbound-requests/:requestId/approve", requirePermission("receiving.approve"), approveInboundRequestController);
receivingRouter.post("/inbound-requests/:requestId/reject", requirePermission("receiving.approve"), rejectInboundRequestController);

receivingRouter.get("/goods-receipts", requirePermission("receiving.read"), listGoodsReceiptsController);
receivingRouter.post("/goods-receipts", requirePermission("receiving.create"), createGoodsReceiptController);
receivingRouter.get("/goods-receipts/:receiptId", requirePermission("receiving.read"), getGoodsReceiptController);
receivingRouter.get("/goods-receipts/:receiptId/items/:itemId", requirePermission("receiving.read"), getReceivingInspectionController);
receivingRouter.put("/goods-receipts/:receiptId/items/:itemId/inspection", requirePermission("receiving.create"), recordReceivingInspectionController);

receivingRouter.get("/approvals", requirePermission("receiving.read"), listReceivingApprovalsController);
