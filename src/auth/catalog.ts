import type { PrismaClient, Prisma } from "../generated/prisma/client.js";
import { normalizeRole } from "./security.js";
export const orderGrants: Record<string, string[]> = {
  ADMIN: ["orders.read","orders.create","orders.update","orders.allocate","orders.prepare","orders.cancel"],
  SUPERVISOR: ["orders.read","orders.allocate","orders.prepare","orders.cancel"],
  OFFICE_STAFF: ["orders.read","orders.create","orders.update"],
  SELLER: ["orders.read"],
};
const managers = ["picking.read","picking.assign","picking.review","packing.read","packing.assign"];
export const fulfillmentGrants: Record<string,string[]> = {
  ADMIN: [...managers,"picking.work","packing.work"], SUPERVISOR: managers,
  WAREHOUSE_STAFF: ["picking.read","picking.work","packing.read","packing.work"],
};
const adjustments = ["adjustments.read", "adjustments.request", "adjustments.approve", "adjustments.reject"];
const damages = ["damages.read", "damages.request", "damages.approve", "damages.reject"];
const returns = ["returns.read", "returns.request", "returns.approve", "returns.reject", "returns.receive"];
export const adjustmentGrants = { ADMIN: adjustments, SUPERVISOR: adjustments };
export const permissionCatalog = [
  ...adjustments,
  ...damages,
  ...returns,
  ...managers, "picking.work", "packing.work",
  ...orderGrants.ADMIN,
  "users.read",
  "users.create",
  "users.update",
  "users.deactivate",
  "users.assign_roles",
  "roles.read",
  "roles.manage",
  "permissions.read",
  "permissions.manage",
  "products.read",
  "products.create",
  "products.update",
  "products.manage_barcodes",
  "owners.read",
  "owners.manage",
  "stores.read",
  "stores.manage",
  "warehouses.read",
  "warehouses.manage",
  "zones.manage",
  "locations.manage",
  "receiving.read",
  "receiving.create",
  "receiving.update",
  "receiving.assign",
  "receiving.inspect",
  "receiving.complete",
  "receiving.approve",
  "receiving.cancel",
  "putaway.read",
  "putaway.assign",
  "putaway.complete",
  "inventory.read",
  "inventory.transfer",
  "inventory.adjust",
  "inventory.movements.read",
  "inventory.damage.read",
  "inventory.expiry.read",
  "reports.read",
  "reports.export",
  "audit.read",
  "settings.manage",
] as const;
const reads = [
  "products.read",
  "owners.read",
  "stores.read",
  "warehouses.read",
  "receiving.read",
  "putaway.read",
  "inventory.read",
  "inventory.movements.read",
  "inventory.damage.read",
  "inventory.expiry.read",
  "reports.read",
  "reports.export",
];
export const roleCatalog: Record<string, readonly string[]> = {
  ADMIN: permissionCatalog,
  SUPERVISOR: [
    ...adjustments,
    ...damages,
    ...returns,
    ...managers,
    ...orderGrants.SUPERVISOR,
    ...reads,
    "receiving.assign",
    "receiving.complete",
    "receiving.approve",
    "putaway.assign",
    "inventory.transfer",
    "inventory.adjust",
  ],
  OFFICE_STAFF: [
    ...orderGrants.OFFICE_STAFF,
    "damages.read",
    "damages.request",
    "returns.read",
    "returns.request",
    ...reads,
    "products.create",
    "products.update",
    "products.manage_barcodes",
    "receiving.create",
    "receiving.update",
    "receiving.cancel",
  ],
  WAREHOUSE_STAFF: [
    ...fulfillmentGrants.WAREHOUSE_STAFF,
    "damages.read",
    "damages.request",
    "returns.read",
    "returns.receive",
    "receiving.read",
    "receiving.inspect",
    "receiving.complete",
    "putaway.read",
    "putaway.complete",
  ],
  SELLER: [
    ...orderGrants.SELLER,
    "damages.read",
    "damages.request",
    "returns.read",
    "returns.request",
    "products.read",
    "owners.read",
    "stores.read",
    "receiving.read",
    "inventory.read",
    "inventory.movements.read",
    "inventory.damage.read",
    "inventory.expiry.read",
    "reports.read",
    "reports.export",
  ],
};
/** Existing grants are never overwritten. Existing empty roles require explicit grant review. */
export async function seedCatalog(db: PrismaClient | Prisma.TransactionClient) {
  const permissions = new Map<string, number>();
  for (const name of permissionCatalog) {
    const p = await db.permission.upsert({
      where: { permissionName: name },
      create: { permissionName: name },
      update: {},
    });
    permissions.set(name, p.id);
  }
  const roles = await db.role.findMany({ include: { rolePermissions: true } });
  for (const [name, grants] of Object.entries(roleCatalog)) {
    const matches = roles.filter((r) => normalizeRole(r.roleName) === name);
    if (matches.length > 1)
      throw new Error(
        `Resolve duplicate canonical role ${name} before seeding`,
      );
    if (matches.length) continue;
    await db.role.create({
      data: {
        roleName: name,
        rolePermissions: {
          create: grants.map((p) => ({ permissionId: permissions.get(p)! })),
        },
      },
    });
  }
}
