import { z } from "zod";
export class DomainError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 422,
  ) {
    super(message);
  }
}
export function requireThat(
  value: unknown,
  message: string,
  code = "INVALID_STATE",
  status = 409,
): asserts value {
  if (!value) throw new DomainError(code, message, status);
}
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new DomainError(
      "VALIDATION",
      result.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; "),
    );
  return result.data;
}
export const id = z.number().int().positive().max(2147483647);
export const quantity = z.number().int().nonnegative().max(2147483647);
export const positiveQuantity = quantity.refine(
  (n) => n > 0,
  "Quantity must be positive",
);
export const text = z.string().trim().min(1).max(2000);
export const keySchema = z.string().trim().min(8).max(100);
export const receiptInput = z
  .object({
    ownerId: id,
    warehouseId: id,
    referenceNo: z.string().trim().min(1).max(100),
    notes: text.optional(),
    draft: z.boolean().default(false),
    items: z
      .array(
        z
          .object({
            sku: z.string().trim().min(1).max(100),
            expectedQuantity: positiveQuantity,
          })
          .strict(),
      )
      .min(1)
      .max(2000),
  })
  .strict();
export const inspectionInput = z
  .object({
    itemId: id,
    barcode: z.string().trim().min(1).max(150).optional(),
    sku: z.string().trim().min(1).max(100).optional(),
    receivedQuantity: quantity,
    acceptedQuantity: quantity,
    rejectedQuantity: quantity,
    damagedQuantity: quantity,
    lotNumber: z.string().trim().min(1).max(100).optional(),
    expiryDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    condition: z
      .enum(["GOOD", "WRONG_BATCH", "EXPIRED", "INCORRECT_PRODUCT"])
      .default("GOOD"),
    inspectionNotes: text.optional(),
    damageReason: text.optional(),
    final: z.boolean().default(false),
  })
  .strict();
export const receiptListInput = z.object({
  ownerId: id.optional(), warehouseId: id.optional(), assignedToId: id.optional(),
  status: z.enum(["DRAFT", "PENDING", "ASSIGNED", "RECEIVING", "AWAITING_APPROVAL", "READY_FOR_PUTAWAY", "PUTAWAY_IN_PROGRESS", "COMPLETED", "CANCELLED"]).optional(),
  search: z.string().trim().max(200).optional(),
  page: id.max(100000).default(1), pageSize: id.max(100).default(25),
  sort: z.enum(["id", "createdAt", "referenceNo", "status"]).default("id"),
  direction: z.enum(["asc", "desc"]).default("desc"),
}).strict();
export const putawayListInput = z.object({
  receiptId: id.optional(), warehouseId: id.optional(), locationId: id.optional(),
  assignedToId: id.optional(), status: z.enum(["ASSIGNED", "COMPLETED"]).optional(),
  page: id.max(100000).default(1), pageSize: id.max(100).default(25),
  direction: z.enum(["asc", "desc"]).default("desc"),
}).strict();
export const putawayInput = z
  .object({
    receiptItemId: id,
    locationId: id,
    assignedToId: id,
    quantity: positiveQuantity,
  })
  .strict();
export const completePutawayInput = z
  .object({
    taskId: id,
    barcode: z.string().trim().min(1).max(150).optional(),
    sku: z.string().trim().min(1).max(100).optional(),
    productId: id,
    lotId: id.nullable(),
    locationCode: z.string().trim().min(1),
    quantity: positiveQuantity,
  })
  .strict();
export const transferInput = z
  .object({
    balanceId: id,
    destinationId: id,
    quantity: positiveQuantity,
    reason: text,
  })
  .strict();
export const adjustmentInput = z
  .object({
    productId: id,
    locationId: id,
    lotId: id.nullable(),
    quantity: positiveQuantity,
    direction: z.enum(["IN", "OUT"]),
    reason: text,
  })
  .strict();
const day = z.iso.date();
export const movementInput = z.object({
  ownerId: id.optional(), productId: id.optional(), lotId: id.optional(),
  locationId: id.optional(), warehouseId: id.optional(),
  movementType: z.enum(["RECEIVING","PUTAWAY","TRANSFER","ADJUSTMENT_IN","ADJUSTMENT_OUT"]).optional(),
  from: day.optional(), to: day.optional(),
  direction: z.enum(["asc","desc"]).default("desc"),
  page: id.max(100000).default(1), pageSize: id.max(100).default(25),
}).strict().refine(q => !q.from || !q.to || q.from <= q.to, "Invalid date range");
const inventoryFields = z
  .object({
    ownerId: id.optional(),
    warehouseId: id.optional(),
    productId: id.optional(),
    lotId: id.optional(),
    sku: z.string().trim().min(1).max(100).optional(),
    barcode: z.string().trim().min(1).max(150).optional(),
    expiryFrom: day.optional(), expiryTo: day.optional(),
    zoneId: id.optional(),
    locationId: id.optional(),
    search: z.string().trim().max(200).optional(),
    batch: z.string().trim().max(100).optional(),
    stockStatus: z.enum(["LOW", "OUT", "IN_STOCK"]).optional(),
    expiryStatus: z.enum(["EXPIRED", "NEAR", "NORMAL", "UNTRACKED", "MISSING"]).optional(),
    warningDays: z
      .union([z.literal(7), z.literal(30), z.literal(90)])
      .default(30),
    page: id.max(100000).default(1),
    pageSize: id.max(100).default(25),
    sort: z.enum(["sku", "name", "available"]).default("sku"),
    direction: z.enum(["asc", "desc"]).default("asc"),
  })
  .strict();
const ordered = (q: { expiryFrom?: string; expiryTo?: string }) =>
  !q.expiryFrom || !q.expiryTo || q.expiryFrom <= q.expiryTo;
export const filterInput = inventoryFields.refine(ordered, "Invalid expiry range");
export const lotInput = inventoryFields.omit({ stockStatus: true, sort: true, search: true }).refine(ordered, "Invalid expiry range");
const bangkokCalendar = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
export function warehouseDate(now: Date): string {
  return bangkokCalendar.format(now);
}
export function shelfDays(date: Date | null, now: Date) {
  return date ? (Date.parse(date.toISOString().slice(0, 10)) - Date.parse(warehouseDate(now))) / 86400000 : null;
}

export function expiryState(date: Date | null, now: Date, warningDays = 30, required = false) {
  const days = shelfDays(date, now);
  if (days === null) return required ? "MISSING" as const : "UNTRACKED" as const;
  // Conservative policy: the printed expiry date itself is no longer sellable.
  return days <= 0
    ? ("EXPIRED" as const)
    : days <= warningDays
      ? ("NEAR" as const)
      : ("NORMAL" as const);
}
export function validDate(raw: string) {
  const value = new Date(`${raw}T00:00:00.000Z`);
  requireThat(
    Number.isFinite(value.getTime()) &&
      value.toISOString().slice(0, 10) === raw,
    "Invalid expiry date",
    "VALIDATION",
    422,
  );
  return value;
}

export function expiryEligible(status: ReturnType<typeof expiryState>) {
  return status !== "EXPIRED" && status !== "MISSING";
}

export function outboundDateEligible(date: Date | null, required: boolean, now: Date) {
  return expiryEligible(expiryState(date, now, undefined, required));
}

export function verifyReservedDate(date: Date | null, required: boolean, now: Date) {
  requireThat(outboundDateEligible(date, required, now),
    "Reserved batch expired or missing required expiry date", "EXPIRY_BLOCKED");
}
