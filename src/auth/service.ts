import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { DomainError, requireThat, parse } from "../stage3/validation.js";
import {
  credential,
  digest,
  emailInput,
  tokenInput,
  passwordInput,
  hashPassword,
  verifyPassword,
  needsRehash,
  normalizeRole,
  unauthorized,
  invalidCredentials,
  warehouseMessage,
} from "./security.js";
import type { Channel } from "./security.js";
import { z } from "zod";
export type Tx = Prisma.TransactionClient;
export type ResetDelivery = (email: string, token: string) => Promise<void>;
export const profileInclude = {
  userRoles: {
    include: {
      role: { include: { rolePermissions: { include: { permission: true } } } },
    },
  },
  owner: true,
  productOwnerAssignments: { include: { owner: true } },
} as const;
type ProfileRecord = Prisma.UserGetPayload<{ include: typeof profileInclude }>;
// Explicit assignments take precedence, even when every linked owner is inactive.
export function activeOwnerIds(user: Pick<ProfileRecord, "ownerId" | "owner" | "productOwnerAssignments">) {
  if (!user.productOwnerAssignments.length)
    return user.ownerId && user.owner?.active ? [user.ownerId] : [];
  return user.productOwnerAssignments.filter(a => a.owner.active).map(a => a.ownerId).sort((a,b) => a-b);
}

export function safeUser(user: ProfileRecord) {
  const roles = [
    ...new Set(user.userRoles.map((r) => normalizeRole(r.role.roleName))),
  ];
  const permissions = [
    ...new Set(
      user.userRoles.flatMap((r) =>
        r.role.rolePermissions.map((p) => p.permission.permissionName),
      ),
    ),
  ].sort();
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    status: user.status,
    hasPassword: !!user.passwordHash,
    roles,
    permissions,
    ownerIds: activeOwnerIds(user),
    createdAt: user.createdAt,
  };
}
export type Identity = ReturnType<typeof safeUser> & {
  sessionId: string;
  channel: Channel;
};
export function allowed(
  identity: Pick<Identity, "permissions">,
  permission: string,
) {
  requireThat(
    identity.permissions.includes(permission),
    "You do not have permission for this action.",
    "FORBIDDEN",
    403,
  );
}
export async function securityAudit(
  tx: Tx,
  actor: number | null,
  action: string,
  recordId = 0,
  metadata: Prisma.InputJsonValue = {},
) {
  await tx.auditLog.create({
    data: {
      userId: actor,
      actionType: action,
      tableName: "security",
      recordId,
      newValues: metadata,
    },
  });
}
export async function securityLock(tx: Tx) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(31004, 1)::text`;
}
export class AuthService {
  constructor(
    readonly db: PrismaClient,
    readonly deliverReset?: ResetDelivery,
    readonly now: () => Date = () => new Date(),
  ) {}
  private usable(user: ProfileRecord | null) {
    return (
      !!user &&
      !(
        user.userRoles.some(
          (r) => normalizeRole(r.role.roleName) === "SELLER",
        ) &&
        user.userRoles.some((r) => normalizeRole(r.role.roleName) !== "SELLER")
      ) &&
      user.status === "ACTIVE" &&
      !user.twoFactorEnabled &&
      user.userRoles.length > 0 &&
      (!user.userRoles.some(r => normalizeRole(r.role.roleName) === "SELLER") || activeOwnerIds(user).length > 0)
    );
  }
  async rateLimit(key: string, limit: number, windowSeconds = 900) {
    const hashed = digest(key);
    const now = this.now();
    const end = new Date(+now + windowSeconds * 1000);
    const rows = await this.db.$queryRaw<
      { count: number }[]
    >`INSERT INTO auth_rate_limits (key,count,"resetsAt") VALUES (${hashed},1,${end}) ON CONFLICT (key) DO UPDATE SET count=CASE WHEN auth_rate_limits."resetsAt"<=${now} THEN 1 ELSE auth_rate_limits.count+1 END,"resetsAt"=CASE WHEN auth_rate_limits."resetsAt"<=${now} THEN ${end} ELSE auth_rate_limits."resetsAt" END RETURNING count`;
    requireThat(
      rows[0].count <= limit,
      "Too many attempts. Please try again later.",
      "RATE_LIMITED",
      429,
    );
  }
  async login(raw: unknown, channel: Channel) {
    const input = parse(
      z
        .object({
          email: emailInput,
          password: z.string().min(1).max(128),
          remember: z.boolean().default(false),
        })
        .strict(),
      raw,
    );
    await this.rateLimit(`login-email:${input.email}`, 5);
    const initial = await this.db.user.findUnique({
      where: { email: input.email },
      include: profileInclude,
    });
    const verified = await verifyPassword(
      initial?.passwordHash ?? null,
      input.password,
    );
    const upgraded =
      verified && initial?.passwordHash && needsRehash(initial.passwordHash)
        ? await hashPassword(input.password)
        : null;
    const result = await this.db.$transaction(async (tx) => {
      await securityLock(tx);
      const user = initial
        ? await tx.user.findUnique({
            where: { id: initial.id },
            include: profileInclude,
          })
        : null;
      if (
        !verified ||
        !this.usable(user) ||
        initial?.passwordHash !== user?.passwordHash
      ) {
        await securityAudit(tx, null, "LOGIN_FAILED");
        return { error: invalidCredentials() };
      }
      const profile = safeUser(user!);
      if (
        channel === "WEB" &&
        profile.roles.every((r) => r === "WAREHOUSE_STAFF")
      ) {
        await securityAudit(tx, user!.id, "WEB_ACCESS_DENIED");
        return {
          error: new DomainError("WRONG_CHANNEL", warehouseMessage, 403),
        };
      }
      // A verified login ends this account's failed-attempt window. Keep the IP limit.
      await tx.authRateLimit.deleteMany({ where: { key: digest(`login-email:${input.email}`) } });
      if (upgraded)
        await tx.user.update({
          where: { id: user!.id },
          data: { passwordHash: upgraded },
        });
      const accessToken = credential(),
        refreshToken = credential();
      const now = this.now();
      const lifetime = input.remember ? 30 * 86400000 : 8 * 60 * 60 * 1000;
      const idleSeconds = Math.floor(lifetime / 1000);
      const session = await tx.authSession.create({
        data: {
          userId: user!.id,
          channel,
          accessHash: digest(accessToken),
          accessExpiresAt: new Date(+now + 900000),
          expiresAt: new Date(+now + lifetime),
          idleExpiresAt: new Date(+now + idleSeconds * 1000),
          idleSeconds,
          refreshes: { create: { hash: digest(refreshToken) } },
        },
      });
      await securityAudit(tx, user!.id, "LOGIN_SUCCESS", user!.id, { channel });
      return {
        accessToken,
        refreshToken,
        user: profile,
        accessExpiresAt: session.accessExpiresAt,
        sessionExpiresAt: session.expiresAt,
      };
    });
    if ("error" in result) throw result.error;
    return result;
  }
  async authenticate(
    token: string,
    tx: Tx | PrismaClient = this.db,
  ): Promise<Identity> {
    if (!tokenInput.safeParse(token).success) throw unauthorized();
    const s = await tx.authSession.findUnique({
      where: { accessHash: digest(token) },
      include: { user: { include: profileInclude } },
    });
    const now = this.now();
    if (
      !s ||
      s.revokedAt ||
      s.accessExpiresAt <= now ||
      s.expiresAt <= now ||
      s.idleExpiresAt <= now ||
      !this.usable(s.user)
    )
      throw unauthorized();
    const profile = safeUser(s.user);
    if (
      s.channel === "WEB" &&
      profile.roles.every((r) => r === "WAREHOUSE_STAFF")
    )
      throw unauthorized();
    return { ...profile, sessionId: s.id, channel: s.channel as Channel };
  }
  async refresh(raw: unknown, channel: Channel) {
    const token = parse(tokenInput, raw);
    const result = await this.db.$transaction(async (tx) => {
      await securityLock(tx);
      const entry = await tx.refreshCredential.findUnique({
        where: { hash: digest(token) },
        include: {
          session: { include: { user: { include: profileInclude } } },
        },
      });
      if (!entry || entry.session.channel !== channel)
        return { error: unauthorized() };
      const s = entry.session;
      const now = this.now();
      if (entry.usedAt) {
        await tx.authSession.update({
          where: { id: s.id },
          data: { revokedAt: now },
        });
        await securityAudit(tx, s.userId, "REFRESH_REUSE", s.userId);
        return { error: unauthorized() };
      }
      if (
        s.revokedAt ||
        s.expiresAt <= now ||
        s.idleExpiresAt <= now ||
        !this.usable(s.user)
      )
        return { error: unauthorized() };
      const user = safeUser(s.user);
      if (channel === "WEB" && user.roles.every((r) => r === "WAREHOUSE_STAFF"))
        return { error: unauthorized() };
      const accessToken = credential(),
        refreshToken = credential();
      await tx.refreshCredential.update({
        where: { hash: entry.hash },
        data: { usedAt: now },
      });
      await tx.refreshCredential.create({
        data: { hash: digest(refreshToken), sessionId: s.id },
      });
      const updated = await tx.authSession.update({
        where: { id: s.id },
        data: {
          accessHash: digest(accessToken),
          accessExpiresAt: new Date(+now + 900000),
          idleExpiresAt: new Date(
            Math.min(+s.expiresAt, +now + s.idleSeconds * 1000),
          ),
        },
      });
      return {
        accessToken,
        refreshToken,
        user,
        accessExpiresAt: updated.accessExpiresAt,
        sessionExpiresAt: updated.expiresAt,
      };
    });
    if ("error" in result) throw result.error;
    return result;
  }
  async logout(token: string, all = false) {
    await this.db.$transaction(async (tx) => {
      await securityLock(tx);
      const actor = await this.authenticate(token, tx);
      await tx.authSession.updateMany({
        where: all
          ? { userId: actor.id, revokedAt: null }
          : { id: actor.sessionId },
        data: { revokedAt: this.now() },
      });
      await securityAudit(
        tx,
        actor.id,
        all ? "LOGOUT_ALL" : "LOGOUT",
        actor.id,
      );
    });
  }
  async logoutRefresh(raw: unknown, channel: Channel) {
    if (!tokenInput.safeParse(raw).success) return;
    await this.db.$transaction(async (tx) => {
      await securityLock(tx);
      const r = await tx.refreshCredential.findUnique({
        where: { hash: digest(raw as string) },
        include: { session: true },
      });
      if (r && r.session.channel === channel) {
        await tx.authSession.update({
          where: { id: r.sessionId },
          data: { revokedAt: this.now() },
        });
        await securityAudit(tx, r.session.userId, "LOGOUT", r.session.userId);
      }
    });
  }
  async changePassword(token: string, raw: unknown) {
    const input = parse(
      z
        .object({
          currentPassword: z.string().min(1).max(128),
          newPassword: passwordInput,
        })
        .strict(),
      raw,
    );
    const actor = await this.authenticate(token);
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: actor.id },
    });
    if (!(await verifyPassword(user.passwordHash, input.currentPassword)))
      throw invalidCredentials();
    const hash = await hashPassword(input.newPassword);
    await this.db.$transaction(async (tx) => {
      await securityLock(tx);
      await this.authenticate(token, tx);
      const current = await tx.user.findUniqueOrThrow({
        where: { id: actor.id },
      });
      if (current.passwordHash !== user.passwordHash) throw unauthorized();
      await tx.user.update({
        where: { id: actor.id },
        data: { passwordHash: hash },
      });
      await tx.authSession.updateMany({
        where: { userId: actor.id },
        data: { revokedAt: this.now() },
      });
      await tx.passwordReset.updateMany({
        where: { userId: actor.id, usedAt: null },
        data: { usedAt: this.now() },
      });
      await securityAudit(tx, actor.id, "PASSWORD_CHANGED", actor.id);
    });
  }
  async requestReset(email: unknown) {
    const normalized = parse(emailInput, email);
    await this.rateLimit(`reset-email:${normalized}`, 5, 3600);
    if (!this.deliverReset) return "not_configured" as const;
    const token = credential();
    const recipient = await this.db.$transaction(async (tx) => {
      await securityLock(tx);
      const user = await tx.user.findUnique({ where: { email: normalized } });
      if (!user || user.status === "INACTIVE") return null;
      await tx.passwordReset.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: this.now() },
      });
      await tx.passwordReset.create({
        data: {
          hash: digest(token),
          userId: user.id,
          expiresAt: new Date(+this.now() + 1800000),
        },
      });
      await securityAudit(tx, null, "RESET_REQUESTED", user.id);
      return user.email;
    });
    if (!recipient) return "ineligible" as const;
    try {
      await this.deliverReset(recipient, token);
      return "accepted" as const;
    } catch {
      await this.db.passwordReset.update({
        where: { hash: digest(token) },
        data: { usedAt: this.now() },
      });
      return "failed" as const;
    }
  }
  async resetPassword(raw: unknown) {
    const input = parse(
      z.object({ token: tokenInput, password: passwordInput }).strict(),
      raw,
    );
    const hash = await hashPassword(input.password);
    await this.db.$transaction(async (tx) => {
      await securityLock(tx);
      const r = await tx.passwordReset.findUnique({
        where: { hash: digest(input.token) },
        include: { user: true },
      });
      if (
        !r ||
        r.usedAt ||
        r.expiresAt <= this.now() ||
        r.user.status === "INACTIVE"
      )
        throw new DomainError(
          "INVALID_RESET",
          "Reset link is invalid or expired.",
          400,
        );
      await tx.user.update({
        where: { id: r.userId },
        data: {
          passwordHash: hash,
          status:
            r.user.status === "ENROLLMENT_REQUIRED" ? "ACTIVE" : r.user.status,
        },
      });
      await tx.passwordReset.updateMany({
        where: { userId: r.userId, usedAt: null },
        data: { usedAt: this.now() },
      });
      await tx.authSession.updateMany({
        where: { userId: r.userId },
        data: { revokedAt: this.now() },
      });
      await securityAudit(tx, r.userId, "PASSWORD_RESET", r.userId);
    });
  }
}
