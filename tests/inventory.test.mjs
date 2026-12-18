import assert from "node:assert/strict";
import { test } from "node:test";
import { movementInput, filterInput, expiryState } from "../dist/stage3/validation.js";

test("inventory date ranges reject reversed bounds and use the Bangkok expiry day", () => {
  assert.equal(movementInput.safeParse({from:"2026-02-02",to:"2026-02-01"}).success,false);
  assert.equal(filterInput.safeParse({expiryFrom:"2026-02-02",expiryTo:"2026-02-01"}).success,false);
  const expiry = new Date("2026-02-02");
  assert.equal(expiryState(expiry,new Date("2026-02-01T16:59:59Z")),"NEAR");
  assert.equal(expiryState(expiry,new Date("2026-02-01T17:00:00Z")),"EXPIRED");
});
