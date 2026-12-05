import assert from "node:assert/strict";
import { test } from "node:test";
import {
  expiryState,
  validDate,
  warehouseDate,
  parse,
  inspectionInput,
} from "../dist/stage3/validation.js";
test("Bangkok midnight, 7/30/90-day expiry windows and strict calendar dates", () => {
  const now = new Date("2026-11-30T17:00:00Z");
  assert.equal(warehouseDate(now), "2026-12-01");
  assert.equal(expiryState(new Date("2026-12-01"), now), "EXPIRED");
  assert.equal(expiryState(new Date("2026-12-08"), now, 7), "NEAR");
  assert.equal(expiryState(new Date("2026-12-09"), now, 7), "NORMAL");
  assert.equal(expiryState(new Date("2026-12-31"), now, 30), "NEAR");
  assert.equal(expiryState(new Date("2027-03-01"), now, 90), "NEAR");
  assert.equal(expiryState(null, now), "UNTRACKED");
  assert.throws(() => validDate("2027-02-30"));
});
test("strict validation rejects untrusted status and fractional quantities", () => {
  const input = {
    itemId: 1,
    barcode: "BAR",
    receivedQuantity: 1,
    acceptedQuantity: 1,
    rejectedQuantity: 0,
    damagedQuantity: 0,
  };
  assert.throws(() =>
    parse(inspectionInput, { ...input, status: "COMPLETED" }),
  );
  assert.throws(() =>
    parse(inspectionInput, { ...input, receivedQuantity: 1.5 }),
  );
});
