import { test } from "node:test";
import assert from "node:assert/strict";
import { create, edit, decision, filters } from "../dist/adjustments/validation.js";

test("corrections require bounded positive quantities and strict balance identity", () => {
  const data = { balanceId: 1, direction: "IN", reason: "  recount ", quantity: 2 };
  assert.equal(create.parse(data).reason, "recount");
  for (const quantity of [0, -1, 1.2, 2147483648, "2"])
    assert.equal(create.safeParse({ ...data, quantity }).success, false);
  for (const field of ["productId","lotId","warehouseId","locationId","ownerId","approvedById","status"])
    assert.equal(create.safeParse({ ...data, [field]: 2 }).success, false);
});
test("decisions require a version and reason, edits cannot retarget, filters are bounded", () => {
  for (const reason of ["", "  ", "a\0b", "x".repeat(2001)])
    assert(!decision.safeParse({ revision: 1, reason }).success);
  assert(!decision.safeParse({ reason: "count" }).success);
  assert(!edit.safeParse({ revision: 1 }).success);
  assert(!edit.safeParse({ revision: 1, balanceId: 2 }).success);
  for (const q of [{ page: "0" }, { pageSize: "101" }, { sort: "xyz" }, { status: "OPEN" }])
    assert(!filters.safeParse(q).success);
});
