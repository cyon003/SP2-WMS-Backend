import { prisma } from "../../lib/prisma.js";

export type AuthUserView = { id: number; fullName: string; email: string; status: string; roles: string[]; permissions: string[]; ownerIds: number[] };

export async function getAuthUserView(userId: number): Promise<AuthUserView | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true, fullName: true, email: true, status: true,
      userRoles: { select: { role: { select: { roleName: true, rolePermissions: { select: { permission: { select: { permissionName: true } } } } } } } },
      productOwnerAssignments: { select: { ownerId: true } },
    },
  });
  if (!user) return null;
  const roles = user.userRoles.map(({ role }) => role.roleName).sort();
  const permissions = [...new Set(user.userRoles.flatMap(({ role }) => role.rolePermissions.map(({ permission }) => permission.permissionName)))].sort();
  const ownerIds = user.productOwnerAssignments.map(({ ownerId }) => ownerId).sort((a, b) => a - b);
  return { id: user.id, fullName: user.fullName, email: user.email, status: user.status, roles, permissions, ownerIds };
}
