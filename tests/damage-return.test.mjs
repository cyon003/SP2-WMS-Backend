import test from "node:test";
import assert from "node:assert/strict";
import {
  damageCreateSchema,
  damageDecisionSchema,
  returnCreateSchema,
  returnDecisionSchema,
} from "../dist/damage-return/validation.js";

test("damage reports accept only positive, complete requests", () => {
  assert.equal(damageCreateSchema.safeParse({
    balanceId: 12,
    source: "AVAILABLE",
    quantity: 3,
    reason: "Carton crushed",
  }).success, true);

  assert.equal(damageCreateSchema.safeParse({
    balanceId: 12,
    source: "AVAILABLE",
    quantity: 0,
    reason: "Carton crushed",
  }).success, false);
});

test("damage and return decisions use explicit, bounded remarks", () => {
  assert.equal(damageDecisionSchema.safeParse({ remarks: "Reviewed" }).success, true);
  assert.equal(damageDecisionSchema.safeParse({ unknown: true }).success, false);
  assert.equal(returnDecisionSchema.safeParse({ locationId: 7, remarks: "Received" }).success, true);
});

test("stock returns require owner, warehouse, product and reason", () => {
  assert.equal(returnCreateSchema.safeParse({
    ownerId: 1,
    warehouseId: 2,
    locationId: 3,
    orderId: 4,
    productId: 5,
    lotId: 6,
    quantity: 2,
    reason: "Customer return",
  }).success, true);

  assert.equal(returnCreateSchema.safeParse({
    ownerId: 1,
    warehouseId: 2,
    productId: 5,
    quantity: -1,
    reason: "",
  }).success, false);
});
