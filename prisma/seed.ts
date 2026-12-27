import { prisma } from "../src/lib/prisma.js";

const permissions = [
  "audit.read", "inventory.damage.read", "inventory.read", "orders.create", "owners.manage", "owners.read",
  "permissions.manage", "permissions.read", "products.update", "receiving.approve", "receiving.assign",
  "receiving.create", "receiving.read", "reports.read", "roles.manage", "roles.read", "settings.manage",
  "users.assign_roles", "users.create", "users.deactivate", "users.read", "users.update",
] as const;
const roleMap: Record<string, readonly string[]> = {
  ADMIN: permissions,
  SUPERVISOR: ["inventory.read", "inventory.damage.read", "receiving.read", "receiving.approve", "receiving.assign", "products.update", "reports.read"],
  OFFICE_STAFF: ["inventory.read", "receiving.read", "receiving.create", "receiving.assign", "products.update", "orders.create", "reports.read"],
  SELLER: ["inventory.read", "reports.read"],
  WAREHOUSE_STAFF: [],
};

try {
  await prisma.$transaction(async (tx) => {
    for (const permissionName of permissions) {
      await tx.permission.upsert({ where: { permissionName }, create: { permissionName }, update: {} });
    }
    for (const [roleName, grants] of Object.entries(roleMap)) {
      const role = await tx.role.upsert({ where: { roleName }, create: { roleName }, update: {} });
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      const records = await tx.permission.findMany({ where: { permissionName: { in: [...grants] } }, select: { id: true } });
      if (records.length) await tx.rolePermission.createMany({ data: records.map(({ id }) => ({ roleId: role.id, permissionId: id })) });
    }
  });
} finally {
  await prisma.$disconnect();
}
