import { z } from "zod";

import { id as positiveId, quantity as nonNegativeQuantity } from "../stage3/validation.js";


export const createInboundRequestSchema = z.object({
  ownerId: positiveId,
  warehouseId: positiveId,
  requestNumber: z.string().trim().min(1),
  requestedArrivalDate: z.coerce.date(),
  items: z.array(z.object({
    productId: positiveId,
    expectedQuantity: positiveId
  }))
});

const inboundStatus = z.enum(["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELLED"]);
const positiveQueryId = z.coerce.number().int().positive();
const paginationSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(25)
});

export const updateInboundRequestDraftSchema = z.object({
  ownerId: positiveId.optional(),
  warehouseId: positiveId.optional(),
  requestNumber: z.string().trim().min(1).optional(),
  requestedArrivalDate: z.coerce.date().optional(),
  items: z.array(z.object({ productId: positiveId, expectedQuantity: positiveId })).optional()
}).strict().refine((value) => Object.keys(value).length > 0, "At least one draft field is required");

export const inboundRequestListSchema = paginationSchema.extend({
  ownerId: positiveQueryId.optional(),
  status: inboundStatus.optional(),
  requestNumber: z.string().trim().min(1).optional()
}).strict();

export const goodsReceiptListSchema = paginationSchema.extend({
  ownerId: positiveQueryId.optional(),
  inboundRequestId: positiveQueryId.optional(),
  status: z.string().trim().min(1).optional(),
  referenceNo: z.string().trim().min(1).optional(),
  productId: positiveQueryId.optional()
}).strict();

export const discrepancyApprovalListSchema = paginationSchema.extend({
  ownerId: positiveQueryId.optional(),
  status: z.string().trim().min(1).optional(),
  goodsReceiptItemId: positiveQueryId.optional()
}).strict();

export const notificationListSchema = paginationSchema.extend({ unreadOnly: z.enum(["true", "false"]).optional() }).strict();
export const idParamSchema = z.object({ id: positiveQueryId }).strict();
export const requestIdParamSchema = z.object({ requestId: positiveQueryId }).strict();
export const receiptIdParamSchema = z.object({ receiptId: positiveQueryId }).strict();
export const notificationIdParamSchema = z.object({ notificationId: positiveQueryId }).strict();
export const receiptItemParamSchema = z.object({ receiptId: positiveQueryId, itemId: positiveQueryId }).strict();

export const inboundTransitionSchema = z.object({
  requestId: positiveId,
  actorId: positiveId,
  note: z.string().optional()
});

export const createGoodsReceiptSchema = z.object({
  ownerId: positiveId,
  warehouseId: positiveId,
  inboundRequestId: positiveId.optional(),
  referenceNo: z.string().trim().min(1),
  receivedAt: z.coerce.date().optional(),
  items: z.array(z.object({
    productId: positiveId,
    lotId: positiveId.optional(),
    inboundRequestItemId: positiveId.optional(),
    expectedQuantity: positiveId.optional(),
    receivedQuantity: nonNegativeQuantity
  }))
});

export const inspectionInputSchema = z.object({
  expectedQuantity: positiveId.optional(),
  receivedQuantity: nonNegativeQuantity,
  acceptedQuantity: nonNegativeQuantity,
  rejectedQuantity: nonNegativeQuantity,
  damagedQuantity: nonNegativeQuantity,
  overReceivedQuantity: nonNegativeQuantity,
  inspectionComplete: z.boolean(),
  inspectionNotes: z.string().nullable().optional(),
  damageReason: z.string().nullable().optional(),
  condition: z.enum(["GOOD","WRONG_BATCH","EXPIRED","INCORRECT_PRODUCT"]).nullable().optional(),
  overReceivedDisposition: z.string().nullable().optional()
}).superRefine((value, context) => {
  if (value.damagedQuantity && !value.damageReason?.trim())
    context.addIssue({ code: "custom", message: "Damage reason required", path: ["damageReason"] });
  const classified = value.acceptedQuantity + value.rejectedQuantity + value.damagedQuantity + value.overReceivedQuantity;
  if (classified > value.receivedQuantity || (value.inspectionComplete && classified !== value.receivedQuantity)) {
    context.addIssue({
      code: "custom",
      message: "Completed inspection quantities must sum to receivedQuantity",
      path: ["receivedQuantity"]
    });
  }
});

export const receivingDiscrepancyApprovalSchema = z.object({
  goodsReceiptItemId: positiveId,
  requestType: z.string().trim().min(1),
  reason: z.string().optional()
});

const notificationSourceSchema = z.union([
  z.object({ inboundRequestId: positiveId }).strict(),
  z.object({ approvalRequestId: positiveId }).strict(),
  z.object({ goodsReceiptId: positiveId }).strict(),
  z.object({ putawayTaskId: positiveId }).strict(),
  z.object({ pickTaskId: positiveId }).strict()
]);

export const createNotificationSchema = z.object({
  title: z.string(),
  message: z.string(),
  notificationType: z.enum([
    "APPROVAL_REQUEST",
    "APPROVAL_RESULT",
    "RECEIVING_UPDATE",
    "PUTAWAY_ASSIGNMENT",
    "PICKING_ASSIGNMENT",
    "SYSTEM"
  ]),
  source: notificationSourceSchema,
  recipientUserIds: z.array(positiveId).refine(
    (ids) => new Set(ids).size === ids.length,
    "Recipient user IDs must be unique"
  )
});
