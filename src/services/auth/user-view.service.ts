import { profileInclude, safeUser } from "../../auth/service.js";
import { prisma } from "../../lib/prisma.js";

export type AuthUserView = { id: number; fullName: string; email: string; status: string; roles: string[]; permissions: string[]; ownerIds: number[] };

export async function getAuthUserView(userId: number): Promise<AuthUserView | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: profileInclude });
  if (!user) return null;
  const { id, fullName, email, status, roles, permissions, ownerIds } = safeUser(user);
  return { id, fullName, email, status, roles: roles.sort(), permissions, ownerIds };
}
