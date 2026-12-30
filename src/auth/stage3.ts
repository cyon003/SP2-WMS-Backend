import { AdjustmentService } from "../adjustments/service.js";
import { DamageReturnService } from "../damage-return/service.js";
import type { Options } from "../stage3/service.js";
import { FulfillmentService } from "../fulfillment/service.js";
import { AuthService, activeOwnerIds, allowed, securityLock } from "./service.js";
import { requireThat } from "../stage3/validation.js";
const operationPermissions: Record<string, string> = {
  CREATE_RECEIPT: "receiving.create",
  IMPORT_RECEIPTS: "receiving.create",
  UPDATE_DRAFT: "receiving.update",
  ASSIGN_RECEIPT: "receiving.assign",
  RECEIVE: "receiving.inspect",
  REVIEW_RECEIVING: "receiving.approve",
  COMPLETE_RECEIVING: "receiving.complete",
  CANCEL_RECEIPT: "receiving.cancel",
  CREATE_PUTAWAY: "putaway.assign",
  ASSIGN_PUTAWAY: "putaway.assign",
  COMPLETE_PUTAWAY: "putaway.complete",
  TRANSFER: "inventory.transfer",
  "damages.request": "damages.request",
  "damages.approve": "damages.approve",
  "damages.reject": "damages.reject",
  "returns.request": "returns.request",
  "returns.approve": "returns.approve",
  "returns.reject": "returns.reject",
  "returns.receive": "returns.receive",
};
/** Trusted adapter used by Receiving REST controllers and internal integrations.
 * Rechecks session + current DB permissions inside each domain transaction.
 */
export async function authorizedStage3(auth: AuthService, accessToken: string) {
  const identity = await auth.authenticate(accessToken);
  const options: Options = {
    now: auth.now,
    async authorizeOperation(tx, actor, operation) {
      await securityLock(tx);
      const current = await auth.authenticate(accessToken, tx);
      requireThat(
        actor.userId === current.id,
        "Verified actor mismatch",
        "FORBIDDEN",
        403,
      );
      if (operation.startsWith("adjustments.")) allowed(current, "adjustments.read");
      if (operation === "adjustments.approve") allowed(current, "inventory.adjust");
      allowed(current, operationPermissions[operation] ?? operation);
    },
    async ownerIdsForUser(userId, tx) {
      const user = await tx.user.findUnique({
        where: { id: userId },
        include: { owner: true, productOwnerAssignments: { include: { owner: true } } },
      });
      return user ? activeOwnerIds(user) : [];
    },
  };
  return { actor: { userId: identity.id }, service: new FulfillmentService(auth.db, options),
    adjustments: new AdjustmentService(auth.db, options),
    damageReturns: new DamageReturnService(auth.db, options) };
}
