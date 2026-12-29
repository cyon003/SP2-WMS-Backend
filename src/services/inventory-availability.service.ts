import { validDate, warehouseDate } from "../stage3/validation.js";
import { prisma } from "../lib/prisma.js";
import { LocationType } from "../generated/prisma/enums.js";

/** Returns on-hand storage inventory minus allocations, excluding expired lots. */
export async function getAvailableQuantity(productId: number, asOf = new Date()): Promise<number> {
  const date = validDate(warehouseDate(asOf));
  const totals = await prisma.inventoryBalance.aggregate({
    where: {
      productId,
      location: { is: { locationType: LocationType.STORAGE, active: true, zone: { active: true, warehouse: { active: true } } } },
      OR: [
        { lotId: null, product: { tracksExpiry: false } },
        { lot: { is: { expiryDate: null } }, product: { tracksExpiry: false } },
        { lot: { is: { expiryDate: { gt: date } } } }
      ]
    },
    _sum: {
      quantityOnHand: true,
      quantityAllocated: true
    }
  });

  return (totals._sum.quantityOnHand ?? 0) - (totals._sum.quantityAllocated ?? 0);
}
