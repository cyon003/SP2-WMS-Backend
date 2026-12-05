import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import { emailInput, normalizeRole } from "./security.js";
import { securityLock, securityAudit } from "./service.js";
import { requireThat } from "../stage3/validation.js";
const legacyRows = z.array(
  z
    .object({
      id: z.string().min(1),
      name: z.string().min(1).max(150),
      email: emailInput,
      role: z.string().min(1),
      createdAt: z.coerce.date(),
      updatedAt: z.coerce.date(),
    })
    .strict(),
);
/** Offline side-by-side import into an already migrated NEW database.
 * Original legacy database is never mutated. Unknown external FK mappings block cutover.
 */
export async function importLegacyUsers(
  target: PrismaClient,
  raw: unknown,
  roleMap: Record<string, string>,
) {
  const rows = legacyRows.parse(raw);
  requireThat(
    new Set(rows.map((r) => r.email)).size === rows.length,
    "Resolve case-insensitive email collisions before import",
    "LEGACY_COLLISION",
    409,
  );
  return target.$transaction(
    async (tx) => {
      await securityLock(tx);
      let imported = 0;
      for (const row of rows) {
        const mapped = roleMap[row.role];
        requireThat(
          mapped,
          "Explicit mapping required for every legacy role",
          "LEGACY_ROLE",
          422,
        );
        const roles = await tx.role.findMany();
        const matches = roles.filter(
          (r) => normalizeRole(r.roleName) === normalizeRole(mapped),
        );
        requireThat(
          matches.length === 1,
          "Mapped role missing or ambiguous",
          "LEGACY_ROLE",
          422,
        );
        const existing = await tx.user.findUnique({
          where: { legacyId: row.id },
        });
        if (existing) {
          requireThat(
            existing.email === row.email && existing.legacyRole === row.role,
            "Existing import mapping differs",
            "LEGACY_COLLISION",
            409,
          );
          continue;
        }
        const user = await tx.user.create({
          data: {
            fullName: row.name,
            email: row.email,
            createdAt: row.createdAt,
            legacyUpdatedAt: row.updatedAt,
            legacyId: row.id,
            legacyRole: row.role,
            status: "ENROLLMENT_REQUIRED",
            passwordHash: null,
            userRoles: { create: { roleId: matches[0].id } },
          },
        });
        await securityAudit(tx, null, "LEGACY_USER_IMPORTED", user.id);
        imported++;
      }
      return {
        imported,
        mapping: await tx.user.findMany({
          where: { legacyId: { in: rows.map((r) => r.id) } },
          select: { id: true, legacyId: true },
        }),
      };
    },
    { timeout: 30000 },
  );
}
