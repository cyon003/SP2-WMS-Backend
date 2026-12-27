import { prisma } from "../../lib/prisma.js";
import { AuthenticationError, RateLimitedError } from "./auth.errors.js";
import { burnPasswordCheck, hashPassword, verifyPassword } from "./password.service.js";
import { clearLoginFailures, isLoginRateLimited, rateLimitSubjects, recordLoginFailure } from "./rate-limit.service.js";
import { newOpaqueToken, tokenHash } from "./token.service.js";
import { getAuthUserView } from "./user-view.service.js";

const ACCESS_MS = 15 * 60 * 1000;
const SESSION_MS = { short: 8 * 60 * 60 * 1000, remember: 30 * 24 * 60 * 60 * 1000 };
export const REFRESH_COOKIE_NAME = "siamhub_refresh";
export type AuthCredentials = { accessToken: string; accessExpiresAt: string; sessionExpiresAt: string; user: NonNullable<Awaited<ReturnType<typeof getAuthUserView>>> };

function credentialPayload(accessToken: string, accessExpiresAt: Date, expiresAt: Date, user: NonNullable<Awaited<ReturnType<typeof getAuthUserView>>>): AuthCredentials {
  return { accessToken, accessExpiresAt: accessExpiresAt.toISOString(), sessionExpiresAt: expiresAt.toISOString(), user };
}

export async function login(input: { email: string; password: string; remember: boolean }, ip: string): Promise<{ credentials: AuthCredentials; refreshToken: string }> {
  const email = input.email.trim().toLowerCase();
  const subjects = rateLimitSubjects(email, ip);
  if (await isLoginRateLimited(subjects)) throw new RateLimitedError("Too many sign-in attempts. Try again later.");
  const matches = await prisma.user.findMany({ where: { email: { equals: email, mode: "insensitive" } }, take: 2 });
  const user = matches.length === 1 ? matches[0] : null;
  const passwordMatches = user ? await verifyPassword(input.password, user.passwordHash) : (await burnPasswordCheck(input.password), false);
  if (!user || !passwordMatches || user.status !== "ACTIVE" || user.twoFactorEnabled) {
    if (user && !user.passwordHash.startsWith("scrypt-v1$")) await burnPasswordCheck(input.password);
    await recordLoginFailure(subjects);
    throw new AuthenticationError("Invalid email or password.");
  }
  await clearLoginFailures(subjects);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (input.remember ? SESSION_MS.remember : SESSION_MS.short));
  const accessExpiresAt = new Date(Math.min(now.getTime() + ACCESS_MS, expiresAt.getTime()));
  const accessToken = newOpaqueToken();
  const refreshToken = newOpaqueToken();
  await prisma.authSession.create({
    data: {
      userId: user.id,
      accessTokenHash: tokenHash(accessToken),
      accessExpiresAt,
      expiresAt,
      refreshCredentials: { create: { tokenHash: tokenHash(refreshToken), expiresAt } },
    },
  });
  const view = await getAuthUserView(user.id);
  if (!view) throw new AuthenticationError("Invalid email or password.");
  return { credentials: credentialPayload(accessToken, accessExpiresAt, expiresAt, view), refreshToken };
}

export async function resolveAccessToken(token: string) {
  if (!token || token.length > 128) return null;
  const session = await prisma.authSession.findUnique({ where: { accessTokenHash: tokenHash(token) }, include: { user: true } });
  const now = new Date();
  if (!session || session.revokedAt || session.expiresAt <= now || session.accessExpiresAt <= now || session.user.status !== "ACTIVE" || session.user.twoFactorEnabled) return null;
  await prisma.authSession.update({ where: { id: session.id }, data: { lastUsedAt: now } });
  return { userId: session.userId, sessionId: session.id };
}

export async function refreshSession(refreshToken: string): Promise<{ credentials: AuthCredentials; refreshToken: string }> {
  if (!refreshToken || refreshToken.length > 128) throw new AuthenticationError("Session is invalid or expired.");
  const hash = tokenHash(refreshToken);
  const match = await prisma.refreshCredential.findUnique({ where: { tokenHash: hash }, select: { sessionId: true } });
  if (!match) throw new AuthenticationError("Session is invalid or expired.");
  const newAccess = newOpaqueToken(), newRefresh = newOpaqueToken(), now = new Date();
  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "session_id" FROM "auth_sessions" WHERE "session_id" = ${match.sessionId} FOR UPDATE`;
    const credential = await tx.refreshCredential.findUnique({ where: { tokenHash: hash } });
    const session = await tx.authSession.findUnique({ where: { id: match.sessionId }, include: { user: true } });
    if (!credential || !session) return { kind: "invalid" as const };
    if (credential.consumedAt) {
      if (!session.revokedAt) await tx.authSession.update({ where: { id: session.id }, data: { revokedAt: now } });
      return { kind: "reused" as const };
    }
    if (session.revokedAt || credential.expiresAt <= now || session.expiresAt <= now || session.user.status !== "ACTIVE" || session.user.twoFactorEnabled) return { kind: "invalid" as const };
    const accessExpiresAt = new Date(Math.min(now.getTime() + ACCESS_MS, session.expiresAt.getTime()));
    await tx.refreshCredential.update({ where: { id: credential.id }, data: { consumedAt: now } });
    await tx.authSession.update({ where: { id: session.id }, data: { accessTokenHash: tokenHash(newAccess), accessExpiresAt, lastUsedAt: now } });
    await tx.refreshCredential.create({ data: { sessionId: session.id, tokenHash: tokenHash(newRefresh), expiresAt: session.expiresAt } });
    return { kind: "ok" as const, userId: session.userId, accessExpiresAt, sessionExpiresAt: session.expiresAt };
  });
  if (outcome.kind !== "ok") throw new AuthenticationError("Session is invalid or expired.");
  const user = await getAuthUserView(outcome.userId);
  if (!user) throw new AuthenticationError("Session is invalid or expired.");
  return { credentials: credentialPayload(newAccess, outcome.accessExpiresAt, outcome.sessionExpiresAt, user), refreshToken: newRefresh };
}

export async function revokeCurrentSession(accessToken?: string, refreshToken?: string) {
  const now = new Date();
  if (accessToken) await prisma.authSession.updateMany({ where: { accessTokenHash: tokenHash(accessToken), revokedAt: null }, data: { revokedAt: now } });
  if (refreshToken) {
    await prisma.authSession.updateMany({ where: { revokedAt: null, refreshCredentials: { some: { tokenHash: tokenHash(refreshToken) } } }, data: { revokedAt: now } });
  }
}

export async function revokeAllSessions(userId: number) {
  await prisma.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function changePassword(userId: number, currentPassword: string, newPassword: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !await verifyPassword(currentPassword, user.passwordHash)) throw new AuthenticationError("Current password is incorrect.");
  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash } });
    await tx.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  });
}
