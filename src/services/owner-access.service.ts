import { AuthorizationError } from "./auth/auth.errors.js";
import type { AuthContext } from "../middleware/authenticate.js";

export function assertOwnerAccess(auth: AuthContext, ownerId: number): number {
  if (!auth.ownerIds.includes(ownerId)) throw new AuthorizationError("You do not have access to this owner.");
  return ownerId;
}

export function scopeToAssignedOwners<T extends { ownerId?: number }>(auth: AuthContext, where: T = {} as T): T & { ownerId: { in: number[] } } {
  if (where.ownerId !== undefined && !auth.ownerIds.includes(where.ownerId)) throw new AuthorizationError("You do not have access to this owner.");
  return { ...where, ownerId: { in: auth.ownerIds } } as T & { ownerId: { in: number[] } };
}
