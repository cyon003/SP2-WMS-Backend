import { numeric } from "../stage3/http-input.js";
import { z } from "zod";
import { adjustmentInput, id, text } from "../stage3/validation.js";

const note = text.regex(/^[^\p{Cc}]+$/u, "Control characters are not allowed");
const correction = adjustmentInput.pick({ direction: true, quantity: true })
  .extend({ reason: note, remarks: note.optional() });
export const create = correction.extend({ balanceId: id });
export const edit = correction.partial().extend({ revision: id }).refine(
  input => Object.keys(input).length > 1, "Specify at least one change");
export const decision = z.strictObject({ revision: id, reason: note });
export const filters = z.strictObject({
  balanceId: numeric.optional(), requestedById: numeric.optional(),
  status: z.enum(["PENDING","APPROVED","REJECTED","CANCELLED"]).optional(),
  search: note.max(100).optional(),
  sort: z.enum(["id","requestedAt","status"]).default("requestedAt"),
  direction: z.enum(["asc","desc"]).default("desc"),
  page: numeric.pipe(id.max(100000)).default(1),
  pageSize: numeric.pipe(id.max(100)).default(25),
});
export const snapshot = create.extend({
  ownerId: id, productId: id, sku: z.string(), warehouseId: id, zoneId: id,
  locationId: id, locationCode: z.string(), lotId: id.nullable(),
  lotNumber: z.string().nullable(), expiryDate: z.iso.date().nullable(),
  onHand: z.number().int().nonnegative(),
});
