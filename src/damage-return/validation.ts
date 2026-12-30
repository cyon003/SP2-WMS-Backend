import { z } from "zod";
import { id, positiveQuantity, text } from "../stage3/validation.js";

export const damageCreateSchema = z.strictObject({
  balanceId: id,
  source: z.enum(["AVAILABLE", "RESERVED"]),
  quantity: positiveQuantity,
  reason: text,
});

export const damageDecisionSchema = z.strictObject({
  remarks: text.optional(),
});

export const returnCreateSchema = z.strictObject({
  ownerId: id,
  warehouseId: id,
  locationId: id.optional(),
  orderId: id.optional(),
  productId: id,
  lotId: id.optional(),
  quantity: positiveQuantity,
  reason: text,
});

export const returnDecisionSchema = z.strictObject({
  remarks: text.optional(),
  locationId: id.optional(),
});

export const damageFilterSchema = z.strictObject({
  ownerId: id.optional(),
  balanceId: id.optional(),
  status: z.enum(["PENDING", "CONFIRMED", "REJECTED", "CANCELLED"]).optional(),
  page: id.max(100000).default(1),
  pageSize: id.max(100).default(25),
});

export const returnFilterSchema = z.strictObject({
  ownerId: id.optional(),
  warehouseId: id.optional(),
  orderId: id.optional(),
  productId: id.optional(),
  status: z.enum(["PENDING", "APPROVED", "RECEIVED", "REJECTED", "CANCELLED"]).optional(),
  page: id.max(100000).default(1),
  pageSize: id.max(100).default(25),
});
