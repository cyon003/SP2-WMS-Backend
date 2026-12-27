import { prisma } from "../lib/prisma.js";
import { LocationType } from "../generated/prisma/enums.js";

/** Returns on-hand storage inventory minus allocations, excluding expired lots. */
export async function getAvailableQuantity(productId: number, asOf = new Date()): Promise<number> {
  const date = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate()));
  const totals = await prisma.inventoryBalance.aggregate({
    where: {
      productId,
      location: { is: { locationType: LocationType.STORAGE } },
      OR: [
        { lotId: null },
        { lot: { is: { expiryDate: null } } },
        { lot: { is: { expiryDate: { gte: date } } } }
      ]
    },
    _sum: {
      quantityOnHand: true,
      quantityAllocated: true
    }
  });

  return (totals._sum.quantityOnHand ?? 0) - (totals._sum.quantityAllocated ?? 0);
}
