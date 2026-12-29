import type { Prisma } from "../generated/prisma/client.js";
import { ReceivingConflictError } from "./receiving.errors.js";

export async function verifyReceivingMaster(
  tx: Prisma.TransactionClient,
  ownerId: number,
  warehouseId: number,
  items: ReadonlyArray<{ productId: number }>,
) {
  const ids = [...new Set(items.map(item => item.productId))];
  const products = await tx.product.count({
    where: { id: { in: ids }, active: true, ownerId, owner: { active: true } },
  });
  if (products !== ids.length || (!ids.length && !await tx.productOwner.count({ where: { id: ownerId, active: true } })))
    throw new ReceivingConflictError("Every product must be active and belong to the selected active owner");
  if (!await tx.warehouse.count({ where: { id: warehouseId, active: true } }))
    throw new ReceivingConflictError("Receiving requires an active warehouse");
}
