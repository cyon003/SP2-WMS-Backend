import { z } from "zod";
import {
  AuthService,
  allowed,
  profileInclude,
  safeUser,
  securityAudit,
  securityLock,
} from "./service.js";
import type { Tx } from "./service.js";
import { emailInput, normalizeRole } from "./security.js";
import { permissionCatalog } from "./catalog.js";
import { id, parse, requireThat } from "../stage3/validation.js";
const paging = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    search: z.string().trim().max(200).default(""),
    status: z.enum(["ACTIVE", "INACTIVE", "ENROLLMENT_REQUIRED"]).optional(),
  })
  .strict();
export class AdminService {
  constructor(readonly auth: AuthService) {}
  async run<T>(
    token: string,
    permission: string,
    work: (tx: Tx, actor: number) => Promise<T>,
  ) {
    return this.auth.db.$transaction(async (tx) => {
      await securityLock(tx);
      const actor = await this.auth.authenticate(token, tx);
      allowed(actor, permission);
      return work(tx, actor.id);
    });
  }
  async manageableUser(tx: Tx, token: string, userId: number) {
    const actor = await this.auth.authenticate(token, tx);
    const user = await tx.user.findUniqueOrThrow({
      where: { id: parse(id, userId) },
      include: profileInclude,
    });
    requireThat(
      safeUser(user).permissions.every((p) => actor.permissions.includes(p)),
      "Cannot manage an account with permissions you do not hold",
      "FORBIDDEN",
      403,
    );
    return user;
  }
  async validateRoles(tx: Tx, roleIds: number[], ownerId: number | null) {
    const roles = await tx.role.findMany({ where: { id: { in: roleIds } } });
    requireThat(
      roles.length === new Set(roleIds).size && roles.length > 0,
      "Select existing roles",
      "VALIDATION",
      422,
    );
    const names = roles.map((r) => normalizeRole(r.roleName));
    requireThat(
      !names.includes("SELLER") || names.every((n) => n === "SELLER"),
      "Seller and internal staff roles must use separate accounts",
      "VALIDATION",
      422,
    );
    if (names.includes("SELLER")) {
      const owner = ownerId
        ? await tx.productOwner.findUnique({ where: { id: ownerId } })
        : null;
      requireThat(
        owner?.active,
        "Seller requires an active product owner",
        "VALIDATION",
        422,
      );
    }
    return roles;
  }
  async keepAdmin(tx: Tx) {
    const users = await tx.user.findMany({
      where: {
        status: "ACTIVE",
        passwordHash: { not: null },
        twoFactorEnabled: false,
      },
      include: profileInclude,
    });
    requireThat(
      users.some(
        (u) =>
          safeUser(u).roles.includes("ADMIN") &&
          safeUser(u).permissions.includes("users.assign_roles"),
      ),
      "The last active administrator cannot be removed",
      "LAST_ADMIN",
      409,
    );
  }
  listUsers(token: string, raw: unknown) {
    const f = parse(paging, raw);
    return this.run(token, "users.read", async (tx) => {
      const where = {
        status: f.status,
        OR: [
          ...(/^(?:USR-)?0*[1-9]\d*$/i.test(f.search) &&
          Number(f.search.replace(/^USR-/i, "")) <= 2147483647
            ? [{ id: Number(f.search.replace(/^USR-/i, "")) }]
            : []),
          { fullName: { contains: f.search, mode: "insensitive" as const } },
          { email: { contains: f.search, mode: "insensitive" as const } },
        ],
      };
      return {
        total: await tx.user.count({ where }),
        page: f.page,
        rows: (
          await tx.user.findMany({
            where,
            include: profileInclude,
            orderBy: { id: "asc" },
            skip: (f.page - 1) * f.pageSize,
            take: f.pageSize,
          })
        ).map(safeUser),
      };
    });
  }
  getUser(token: string, userId: number) {
    return this.run(token, "users.read", async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: parse(id, userId) },
        include: profileInclude,
      });
      requireThat(user, "User not found", "NOT_FOUND", 404);
      return safeUser(user);
    });
  }
  createUser(token: string, raw: unknown) {
    const input = parse(
      z
        .object({
          fullName: z.string().trim().min(1).max(150),
          email: emailInput,
          roleIds: z.array(id).min(1).max(10),
          ownerId: id.nullable().default(null),
        })
        .strict(),
      raw,
    );
    return this.run(token, "users.create", async (tx, actor) => {
      allowed(await this.auth.authenticate(token, tx), "users.assign_roles");
      await this.validateRoles(tx, input.roleIds, input.ownerId);
      const me = await this.auth.authenticate(token, tx);
      const grants = await tx.rolePermission.findMany({
        where: { roleId: { in: input.roleIds } },
        include: { permission: true },
      });
      requireThat(
        grants.every((p) =>
          me.permissions.includes(p.permission.permissionName),
        ),
        "Cannot grant permissions you do not hold",
        "FORBIDDEN",
        403,
      );
      const user = await tx.user.create({
        data: {
          fullName: input.fullName,
          email: input.email,
          status: "ENROLLMENT_REQUIRED",
          ownerId: input.ownerId,
          ...(input.ownerId
            ? {
                productOwnerAssignments: {
                  create: [{ ownerId: input.ownerId }],
                },
              }
            : {}),
          userRoles: {
            create: [...new Set(input.roleIds)].map((roleId) => ({ roleId })),
          },
        },
        include: profileInclude,
      });
      await securityAudit(tx, actor, "USER_CREATED", user.id);
      return safeUser(user);
    });
  }
  updateUser(token: string, userId: number, raw: unknown) {
    const input = parse(
      z
        .object({
          fullName: z.string().trim().min(1).max(150),
          email: emailInput,
          roleIds: z.array(id).min(1).max(10).optional(),
          ownerId: id.nullable().optional(),
          status: z
            .enum(["ACTIVE", "INACTIVE", "ENROLLMENT_REQUIRED"])
            .optional(),
        })
        .strict(),
      raw,
    );
    return this.run(token, "users.update", async (tx, actor) => {
      const user = await this.manageableUser(tx, token, userId);
      const me = await this.auth.authenticate(token, tx);
      if (input.roleIds !== undefined || input.ownerId !== undefined)
        allowed(me, "users.assign_roles");
      if (input.status !== undefined) allowed(me, "users.deactivate");
      const roles =
        input.roleIds !== undefined ||
        input.ownerId !== undefined ||
        (input.status !== undefined && input.status !== "INACTIVE")
          ? await this.validateRoles(
              tx,
              input.roleIds ?? user.userRoles.map((r) => r.roleId),
              input.ownerId !== undefined ? input.ownerId : user.ownerId,
            )
          : [];

      if (input.roleIds !== undefined) {
        const grants = await tx.rolePermission.findMany({
          where: { roleId: { in: input.roleIds } },
          include: { permission: true },
        });
        requireThat(
          grants.every((p) =>
            me.permissions.includes(p.permission.permissionName),
          ),
          "Cannot grant permissions you do not hold",
          "FORBIDDEN",
          403,
        );
        await tx.userRole.deleteMany({ where: { userId } });
        await tx.userRole.createMany({
          data: roles.map((r) => ({ userId, roleId: r.id })),
        });
        await securityAudit(tx, actor, "USER_ROLES_CHANGED", userId, {
          roleIds: input.roleIds,
        });
      }
      if (input.status !== undefined)
        this.validateStatus(input.status, !!user.passwordHash);
      if (input.ownerId !== undefined) {
        await tx.userProductOwner.deleteMany({ where: { userId } });
        if (input.ownerId !== null) {
          await tx.userProductOwner.create({
            data: { userId, ownerId: input.ownerId },
          });
        }
      }
      await tx.user.update({
        where: { id: userId },
        data: {
          fullName: input.fullName,
          email: input.email,
          ownerId: input.ownerId,
          status: input.status,
        },
      });
      await this.keepAdmin(tx);
      requireThat(
        !(actor === userId && input.status === "INACTIVE"),
        "You cannot deactivate your own account",
        "SELF_DEACTIVATION",
        409,
      );
      await tx.authSession.updateMany({
        where: { userId },
        data: { revokedAt: this.auth.now() },
      });
      await tx.passwordReset.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: this.auth.now() },
      });
      await securityAudit(tx, actor, "USER_UPDATED", userId);
      if (input.status !== undefined)
        await securityAudit(tx, actor, "USER_STATUS_CHANGED", userId, {
          status: input.status,
        });
      if (input.ownerId !== undefined)
        await securityAudit(tx, actor, "USER_OWNER_CHANGED", userId, {
          ownerIds: input.ownerId ? [input.ownerId] : [],
        });
      return { ok: true };
    });
  }
  private validateStatus(status: string, hasPassword: boolean) {
    requireThat(
      status !== "ACTIVE" || hasPassword,
      "Credential enrollment is required first",
      "VALIDATION",
      422,
    );
    requireThat(
      status !== "ENROLLMENT_REQUIRED" || !hasPassword,
      "Accounts with a password must be restored as Active",
      "VALIDATION",
      422,
    );
  }
  status(token: string, userId: number, raw: unknown) {
    const { status } = parse(
      z
        .object({
          status: z.enum(["ACTIVE", "INACTIVE", "ENROLLMENT_REQUIRED"]),
        })
        .strict(),
      raw,
    );
    return this.run(token, "users.deactivate", async (tx, actor) => {
      const user = await this.manageableUser(tx, token, userId);
      this.validateStatus(status, !!user.passwordHash);
      if (status !== "INACTIVE")
        await this.validateRoles(
          tx,
          user.userRoles.map((r) => r.roleId),
          user.ownerId,
        );
      await tx.user.update({ where: { id: userId }, data: { status } });
      await this.keepAdmin(tx);
      requireThat(
        !(actor === userId && status === "INACTIVE"),
        "You cannot deactivate your own account",
        "SELF_DEACTIVATION",
        409,
      );
      await tx.authSession.updateMany({
        where: { userId },
        data: { revokedAt: this.auth.now() },
      });
      await tx.passwordReset.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: this.auth.now() },
      });
      await securityAudit(tx, actor, "USER_STATUS_CHANGED", userId, { status });
      return { ok: true };
    });
  }
  assignRoles(token: string, userId: number, raw: unknown) {
    const { roleIds } = parse(
      z.object({ roleIds: z.array(id).min(1).max(10) }).strict(),
      raw,
    );
    return this.run(token, "users.assign_roles", async (tx, actor) => {
      await this.manageableUser(tx, token, userId);
      const user = await tx.user.findUniqueOrThrow({
        where: { id: parse(id, userId) },
      });
      const roles = await this.validateRoles(tx, roleIds, user.ownerId);
      const me = await this.auth.authenticate(token, tx);
      const grants = await tx.rolePermission.findMany({
        where: { roleId: { in: roleIds } },
        include: { permission: true },
      });
      requireThat(
        grants.every((p) =>
          me.permissions.includes(p.permission.permissionName),
        ),
        "Cannot grant permissions you do not hold",
        "FORBIDDEN",
        403,
      );
      await tx.userRole.deleteMany({ where: { userId } });
      await tx.userRole.createMany({
        data: roles.map((r) => ({ userId, roleId: r.id })),
      });
      await this.keepAdmin(tx);
      await tx.authSession.updateMany({
        where: { userId },
        data: { revokedAt: this.auth.now() },
      });
      await securityAudit(tx, actor, "USER_ROLES_CHANGED", userId, { roleIds });
      return { ok: true };
    });
  }
  owners(token: string, userId: number, raw?: unknown) {
    return this.run(
      token,
      raw === undefined ? "users.read" : "users.update",
      async (tx, actor) => {
        const user = await tx.user.findUniqueOrThrow({
          where: { id: parse(id, userId) },
          include: profileInclude,
        });
        if (raw === undefined) {
          const assigned = user.productOwnerAssignments.map((a) => a.ownerId);
          return {
            ownerIds:
              assigned.length > 0
                ? assigned.sort((a, b) => a - b)
                : user.ownerId
                  ? [user.ownerId]
                  : [],
          };
        }
        await this.manageableUser(tx, token, userId);
        allowed(await this.auth.authenticate(token, tx), "users.assign_roles");
        const { ownerIds } = parse(
          z.object({ ownerIds: z.array(id) }).strict(),
          raw,
        );
        const uniqueOwnerIds = [...new Set(ownerIds)].sort((a, b) => a - b);
        if (uniqueOwnerIds.length > 0) {
          const activeOwners = await tx.productOwner.findMany({
            where: { id: { in: uniqueOwnerIds }, active: true },
            select: { id: true },
          });
          requireThat(
            activeOwners.length === uniqueOwnerIds.length,
            "All assigned product owners must be active",
            "VALIDATION",
            422,
          );
        }
        await this.validateRoles(
          tx,
          user.userRoles.map((r) => r.roleId),
          uniqueOwnerIds[0] ?? null,
        );
        await tx.userProductOwner.deleteMany({ where: { userId } });
        if (uniqueOwnerIds.length > 0) {
          await tx.userProductOwner.createMany({
            data: uniqueOwnerIds.map((ownerId) => ({ userId, ownerId })),
          });
        }
        await tx.user.update({
          where: { id: userId },
          data: { ownerId: uniqueOwnerIds[0] ?? null },
        });
        await tx.authSession.updateMany({
          where: { userId },
          data: { revokedAt: this.auth.now() },
        });
        await securityAudit(tx, actor, "USER_OWNER_CHANGED", userId, {
          ownerIds: uniqueOwnerIds,
        });
        return { ownerIds: uniqueOwnerIds };
      },
    );
  }
  roles(token: string, roleId?: number) {
    return this.run(token, "roles.read", async (tx) => {
      const where = roleId ? { id: parse(id, roleId) } : {};
      const rows = await tx.role.findMany({
        where,
        include: { rolePermissions: { include: { permission: true } } },
        orderBy: { id: "asc" },
      });
      if (roleId) requireThat(rows.length, "Role not found", "NOT_FOUND", 404);
      return rows.map((r) => ({
        id: r.id,
        name: r.roleName,
        description: r.description,
        permissions: r.rolePermissions.map((p) => p.permission.permissionName),
      }));
    });
  }
  editRole(token: string, raw: unknown, roleId?: number) {
    const input = parse(
      z
        .object({
          name: z.string().regex(/^[A-Z][A-Z0-9_]{2,49}$/),
          description: z.string().max(1000).optional(),
        })
        .strict(),
      raw,
    );
    return this.run(token, "roles.manage", async (tx, actor) => {
      const all = await tx.role.findMany();
      requireThat(
        !all.some(
          (r) =>
            r.id !== roleId &&
            normalizeRole(r.roleName) === normalizeRole(input.name),
        ),
        "Role name already exists",
        "DUPLICATE",
        409,
      );
      if (roleId) {
        const old = all.find((r) => r.id === roleId);
        requireThat(old, "Role not found", "NOT_FOUND", 404);
        requireThat(
          ![
            "ADMIN",
            "SUPERVISOR",
            "OFFICE_STAFF",
            "WAREHOUSE_STAFF",
            "SELLER",
          ].includes(normalizeRole(old.roleName)) ||
            old.roleName === input.name,
          "System roles cannot be renamed",
          "VALIDATION",
          422,
        );
      }
      const role = roleId
        ? await tx.role.update({
            where: { id: roleId },
            data: { roleName: input.name, description: input.description },
          })
        : await tx.role.create({
            data: { roleName: input.name, description: input.description },
          });
      await securityAudit(tx, actor, "ROLE_UPDATED", role.id);
      return role;
    });
  }
  rolePermissions(token: string, roleId: number, raw: unknown) {
    const input = parse(
      z
        .object({
          permissions: z
            .array(z.enum(permissionCatalog))
            .max(permissionCatalog.length),
        })
        .strict(),
      raw,
    );
    return this.run(token, "permissions.manage", async (tx, actor) => {
      allowed(await this.auth.authenticate(token, tx), "roles.manage");
      const me = await this.auth.authenticate(token, tx);
      requireThat(
        input.permissions.every((p) => me.permissions.includes(p)),
        "Cannot grant permissions you do not hold",
        "FORBIDDEN",
        403,
      );
      const role = await tx.role.findUniqueOrThrow({
        where: { id: parse(id, roleId) },
      });
      if (normalizeRole(role.roleName) === "ADMIN")
        requireThat(
          permissionCatalog.every((p) => input.permissions.includes(p)),
          "Administrator system permissions cannot be removed",
          "LAST_ADMIN",
          409,
        );
      const perms = await tx.permission.findMany({
        where: { permissionName: { in: input.permissions } },
      });
      requireThat(
        perms.length === new Set(input.permissions).size,
        "Unknown permission",
        "VALIDATION",
        422,
      );
      await tx.rolePermission.deleteMany({ where: { roleId } });
      await tx.rolePermission.createMany({
        data: perms.map((p) => ({ roleId, permissionId: p.id })),
      });
      await securityAudit(tx, actor, "ROLE_PERMISSIONS_CHANGED", roleId, {
        permissions: input.permissions,
      });
      return { ok: true };
    });
  }
  permissions(token: string) {
    return this.run(token, "permissions.read", (tx) =>
      tx.permission.findMany({ orderBy: { permissionName: "asc" } }),
    );
  }
  ownerOptions(token: string) {
    return this.run(token, "owners.read", async (tx) => {
      const actor = await this.auth.authenticate(token, tx);
      return tx.productOwner.findMany({
        where: {
          active: true,
          ...(actor.roles.includes("SELLER")
            ? { id: { in: actor.ownerIds } }
            : {}),
        },
        select: { id: true, ownerName: true },
        take: 100,
        orderBy: { id: "asc" },
      });
    });
  }
  audit(token: string, raw: unknown) {
    const f = parse(paging, raw);
    return this.run(token, "audit.read", async (tx) => ({
      rows: await tx.auditLog.findMany({
        where: { tableName: "security" },
        select: {
          id: true,
          userId: true,
          actionType: true,
          recordId: true,
          newValues: true,
          createdAt: true,
        },
        orderBy: { id: "desc" },
        take: f.pageSize,
        skip: (f.page - 1) * f.pageSize,
      }),
    }));
  }
}
