import type { Request } from "express";
import { z } from "zod";
import { id, keySchema, parse } from "./validation.js";

export const empty = z.strictObject({});
export const numeric = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(id);
export const pathId = (value: unknown) => parse(numeric, value);
export const requestKey = (req: Request) => parse(keySchema, req.get("Idempotency-Key"));

// Leave other fields intact for each endpoint's strict query schema.
export function numericQuery(req: Request, fields: readonly string[]) {
  const query: Record<string, unknown> = { ...req.query };
  for (const field of fields) {
    if (Object.hasOwn(query, field)) query[field] = parse(numeric, query[field]);
  }
  return query;
}
