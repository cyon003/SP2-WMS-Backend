import { z } from "zod";
export const recordId = z.coerce.number().int().positive().max(2147483647);
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => text(max).nullable().optional();
const integer = z.number().int().min(0).max(2147483647);
export const schemas = {
  sellers: z
    .object({
      ownerName: text(150),
      address: optionalText(4000),
      active: z.boolean().optional(),
    })
    .strict(),
  products: z
    .object({
      ownerId: z.number().int().positive().max(2147483647),
      sku: text(100),
      productName: text(255),
      unit: text(50),
      weight: z
        .number()
        .min(0)
        .max(99999999.99)
        .multipleOf(0.01)
        .nullable()
        .optional(),
      tracksLot: z.boolean().optional(),
      tracksExpiry: z.boolean().optional(),
      minStockLevel: integer.optional(),
      active: z.boolean().optional(),
    })
    .strict(),
  warehouses: z
    .object({
      warehouseName: text(150),
      address: optionalText(4000),
      active: z.boolean().optional(),
    })
    .strict(),
  zones: z
    .object({
      warehouseId: z.number().int().positive().max(2147483647),
      zoneName: text(100),
      description: optionalText(4000),
      active: z.boolean().optional(),
    })
    .strict(),
  locations: z
    .object({
      zoneId: z.number().int().positive().max(2147483647),
      locationCode: text(100).regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/),
      rowNo: optionalText(50),
      levelNo: optionalText(50),
      bayNo: optionalText(50),
      capacity: integer.nullable().optional(),
      locationType: z.enum(["STORAGE", "STAGING", "QUARANTINE"]),
      active: z.boolean().optional(),
    })
    .strict(),
};
export type Kind = keyof typeof schemas;
export const query = z
  .object({
    page: recordId.max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    search: z.string().trim().max(200).default(""),
    active: z.enum(["true", "false"]).optional(),
    ownerId: recordId.optional(),
    warehouseId: recordId.optional(),
    zoneId: recordId.optional(),
    unit: text(50).optional(),
    barcode: text(150).optional(),
    sortBy: text(50).default("id"),
    sortOrder: z.enum(["asc", "desc"]).default("asc"),
  })
  .strict();
export const barcodeBody = z.object({ barcodeValue: text(150) }).strict();

export const unitQuery = query.pick({
  page: true,
  pageSize: true,
  search: true,
  sortOrder: true,
});
