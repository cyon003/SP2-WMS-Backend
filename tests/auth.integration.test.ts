import assert from "node:assert/strict";
import { after, test } from "node:test";
import app from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { assertOwnerAccess, scopeToAssignedOwners } from "../src/services/owner-access.service.js";
import { hashPassword, verifyPassword } from "../src/services/auth/password.service.js";
import { isLoginRateLimited, rateLimitSubjects, recordLoginFailure } from "../src/services/auth/rate-limit.service.js";
import { AuthorizationError } from "../src/services/auth/auth.errors.js";
import { getAuthUserView } from "../src/services/auth/user-view.service.js";
import { tokenHash } from "../src/services/auth/token.service.js";
import { requirePermission } from "../src/middleware/require-permission.js";
import { refreshCookieOptions } from "../src/controllers/auth.controller.js";

const unique = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const origin = process.env.FRONTEND_URL || "http://localhost:5173";
const cookieFrom = (response: Response) => {
  const raw = response.headers.get("set-cookie") ?? "";
  return raw.match(/siamhub_refresh=([^;]+)/)?.[1];
};
async function post(base: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
}

after(async () => prisma.$disconnect());

test("authentication, rotating sessions, RBAC, owners and login limits work against PostgreSQL", async () => {
  const tag = unique();
  const password = "Correct-Horse-Battery-9!";
  const email = `auth-${tag}@example.invalid`;
  const ipSubject = `test-ip-${tag}`;
  const accountSubjects = rateLimitSubjects(email, ipSubject);
  const ipOnlySubjects = rateLimitSubjects(`different-${tag}@example.invalid`, `shared-ip-${tag}`);
  const thresholdSubjects = rateLimitSubjects(`threshold-${tag}@example.invalid`, `account-ip-${tag}`);
  const userIds: number[] = [];
  const ownerIds: number[] = [];
  const roleIds: number[] = [];
  let server: ReturnType<typeof app.listen> | undefined;
  let observedIp: string | undefined;
  try {
    const savedNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    assert.equal(refreshCookieOptions().secure, true);
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = savedNodeEnv;
    const digest = await hashPassword(password);
    assert.match(digest, /^scrypt-v1\$32768\$8\$1\$/);
    assert.equal(await verifyPassword(password, digest), true);
    assert.equal(await verifyPassword("wrong password", digest), false);
    assert.equal(await verifyPassword(password, "legacy-unknown-format"), false);

    await prisma.role.upsert({ where: { roleName: "SUPERVISOR" }, create: { roleName: "SUPERVISOR" }, update: {} });
    await prisma.permission.upsert({ where: { permissionName: "receiving.approve" }, create: { permissionName: "receiving.approve" }, update: {} });
    await prisma.$executeRaw`INSERT INTO "Role_Permissions" ("role_id", "permission_id")
      SELECT r."role_id", p."permission_id" FROM "Roles" r CROSS JOIN "Permissions" p
      WHERE r."role_name" = 'SUPERVISOR' AND p."permission_name" = 'receiving.approve'
      ON CONFLICT DO NOTHING`;
    const owner = await prisma.productOwner.create({ data: { ownerName: `auth-owner-${tag}` } });
    const secondOwner = await prisma.productOwner.create({ data: { ownerName: `auth-owner-2-${tag}` } });
    ownerIds.push(owner.id, secondOwner.id);
    const testRole = await prisma.role.create({ data: { roleName: `AUTH_TEST_${tag}` } });
    roleIds.push(testRole.id);
    const elevatedPermission = await prisma.permission.findUniqueOrThrow({ where: { permissionName: "users.update" } });
    await prisma.rolePermission.create({ data: { roleId: testRole.id, permissionId: elevatedPermission.id } });
    const user = await prisma.user.create({
      data: {
        fullName: "Authentication Integration User", email, passwordHash: digest,
        userRoles: { create: [{ role: { connect: { roleName: "SUPERVISOR" } } }, { role: { connect: { id: testRole.id } } }] },
        productOwnerAssignments: { createMany: { data: [{ ownerId: owner.id }, { ownerId: secondOwner.id }] } },
      },
    });
    userIds.push(user.id);
    const view = await getAuthUserView(user.id);
    assert.deepEqual(view?.ownerIds, [owner.id, secondOwner.id].sort((a, b) => a - b));
    assert.ok(view?.permissions.includes("receiving.approve"));
    assert.ok(view?.permissions.includes("users.update"));
    await prisma.rolePermission.delete({ where: { roleId_permissionId: { roleId: testRole.id, permissionId: elevatedPermission.id } } });
    assert.equal((await getAuthUserView(user.id))?.permissions.includes("users.update"), false);
    await prisma.rolePermission.create({ data: { roleId: testRole.id, permissionId: elevatedPermission.id } });
    assert.equal((await getAuthUserView(user.id))?.permissions.includes("users.update"), true);
    const context = { userId: user.id, sessionId: 1, roles: view?.roles ?? [], permissions: view?.permissions ?? [], ownerIds: view?.ownerIds ?? [] };
    let allowed = false;
    requirePermission("receiving.approve")({ auth: context } as never, { status: (code: number) => ({ json: () => { assert.equal(code, 403); } }) } as never, () => { allowed = true; });
    assert.equal(allowed, true);
    let deniedCode = 0;
    requirePermission("permissions.manage")({ auth: context } as never, { status: (code: number) => { deniedCode = code; return { json: () => undefined }; } } as never, () => undefined);
    assert.equal(deniedCode, 403);
    assert.equal(assertOwnerAccess(context, owner.id), owner.id);
    assert.deepEqual(scopeToAssignedOwners(context).ownerId, { in: context.ownerIds });
    assert.throws(() => assertOwnerAccess(context, 999999999), AuthorizationError);

    const inactive = await prisma.user.create({ data: { fullName: "Inactive auth test", email: `inactive-${tag}@example.invalid`, passwordHash: digest, status: "INACTIVE" } });
    const twoFactor = await prisma.user.create({ data: { fullName: "Two factor auth test", email: `twofactor-${tag}@example.invalid`, passwordHash: digest, twoFactorEnabled: true } });
    userIds.push(inactive.id, twoFactor.id);

    server = app.listen(0);
    server.on("connection", (socket) => { observedIp = socket.remoteAddress; });
    await new Promise<void>((resolve) => server?.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;

    const loginResponse = await post(base, "/api/auth/login", { email: email.toUpperCase(), password, remember: false });
    assert.equal(loginResponse.status, 200);
    const credentials = await loginResponse.json() as { accessToken: string; accessExpiresAt: string; sessionExpiresAt: string; user: Record<string, unknown> };
    assert.match(credentials.accessToken, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(Date.parse(credentials.sessionExpiresAt) - Date.now() < 8 * 60 * 60 * 1000 + 5000);
    assert.deepEqual(credentials.user.ownerIds, [owner.id, secondOwner.id].sort((a, b) => a - b));
    for (const sensitive of ["passwordHash", "pinHash", "refreshToken", "accessTokenHash"]) assert.equal(sensitive in credentials.user, false);
    const cookie = cookieFrom(loginResponse);
    assert.ok(cookie);
    const setCookie = loginResponse.headers.get("set-cookie") ?? "";
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Path=\/api\/auth/i);
    assert.doesNotMatch(setCookie, /; Secure/i);
    assert.equal(await prisma.authSession.count({ where: { userId: user.id, refreshCredentials: { some: { tokenHash: tokenHash(cookie!) } } } }), 1);

    const me = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${credentials.accessToken}` } });
    assert.equal(me.status, 200);
    const noToken = await fetch(`${base}/api/auth/me`);
    assert.equal(noToken.status, 401);
    for (const blockedEmail of [`inactive-${tag}@example.invalid`, `twofactor-${tag}@example.invalid`, `missing-${tag}@example.invalid`]) {
      const blocked = await post(base, "/api/auth/login", { email: blockedEmail, password, remember: false });
      assert.equal(blocked.status, 401);
      assert.deepEqual(await blocked.json(), { error: { message: "Invalid email or password." } });
    }

    const refreshResponse = await post(base, "/api/auth/refresh", {}, { cookie: `siamhub_refresh=${cookie}`, origin });
    assert.equal(refreshResponse.status, 200);
    const refreshed = await refreshResponse.json() as typeof credentials;
    const rotatedCookie = cookieFrom(refreshResponse);
    assert.ok(rotatedCookie && rotatedCookie !== cookie);
    const replay = await post(base, "/api/auth/refresh", {}, { cookie: `siamhub_refresh=${cookie}`, origin });
    assert.equal(replay.status, 401);
    const revokedMe = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${refreshed.accessToken}` } });
    assert.equal(revokedMe.status, 401);

    const concurrentLogin = await post(base, "/api/auth/login", { email, password, remember: true });
    const concurrentCredentials = await concurrentLogin.json() as typeof credentials;
    const concurrentCookie = cookieFrom(concurrentLogin);
    assert.ok(concurrentCookie);
    const activeBeforeExpiry = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${concurrentCredentials.accessToken}` } });
    assert.equal(activeBeforeExpiry.status, 200);
    const concurrentResults = await Promise.all([
      post(base, "/api/auth/refresh", {}, { cookie: `siamhub_refresh=${concurrentCookie}`, origin }),
      post(base, "/api/auth/refresh", {}, { cookie: `siamhub_refresh=${concurrentCookie}`, origin }),
    ]);
    assert.deepEqual(concurrentResults.map((response) => response.status).sort(), [200, 401]);
    const winner = concurrentResults.find((response) => response.status === 200)!;
    const concurrentRotated = await winner.json() as typeof credentials;
    const thirtyDaySession = await prisma.authSession.findUniqueOrThrow({ where: { accessTokenHash: tokenHash(concurrentRotated.accessToken) } });
    await prisma.authSession.update({ where: { id: thirtyDaySession.id }, data: { accessExpiresAt: new Date(Date.now() - 1000), expiresAt: new Date(Date.now() - 1000), revokedAt: null } });
    const expired = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${concurrentRotated.accessToken}` } });
    assert.equal(expired.status, 401);
    await prisma.authSession.update({ where: { id: thirtyDaySession.id }, data: { revokedAt: new Date() } });

    const logoutLogin = await post(base, "/api/auth/login", { email, password, remember: false });
    const logoutCredentials = await logoutLogin.json() as typeof credentials;
    const logoutCookie = cookieFrom(logoutLogin);
    assert.ok(logoutCookie);
    const logout = await post(base, "/api/auth/logout", {}, { authorization: `Bearer ${logoutCredentials.accessToken}`, origin, cookie: `siamhub_refresh=${logoutCookie}` });
    assert.equal(logout.status, 200);
    assert.equal(await prisma.authSession.count({ where: { userId: user.id, revokedAt: null } }), 0);

    for (let i = 0; i < 5; i++) await recordLoginFailure(thresholdSubjects);
    assert.equal(await isLoginRateLimited(thresholdSubjects), true);
    for (let i = 0; i < 20; i++) await recordLoginFailure(ipOnlySubjects);
    assert.equal(await isLoginRateLimited(ipOnlySubjects), true);

    const passwordChangeLogin = await post(base, "/api/auth/login", { email, password, remember: false });
    const passwordChangeCredentials = await passwordChangeLogin.json() as typeof credentials;
    const passwordChange = await post(base, "/api/auth/change-password", { currentPassword: password, newPassword: "Different-Secure-Password-9!" }, { authorization: `Bearer ${passwordChangeCredentials.accessToken}` });
    assert.equal(passwordChange.status, 200);
    const oldPasswordLogin = await post(base, "/api/auth/login", { email, password, remember: false });
    assert.equal(oldPasswordLogin.status, 401);
    const allSessionsLogin = await post(base, "/api/auth/login", { email, password: "Different-Secure-Password-9!", remember: false });
    const allSessionsCredentials = await allSessionsLogin.json() as typeof credentials;
    const allSessionsCookie = cookieFrom(allSessionsLogin);
    assert.ok(allSessionsCookie);
    const logoutAll = await post(base, "/api/auth/logout-all", {}, { authorization: `Bearer ${allSessionsCredentials.accessToken}`, origin, cookie: `siamhub_refresh=${allSessionsCookie}` });
    assert.equal(logoutAll.status, 200);
    assert.equal(await prisma.authSession.count({ where: { userId: user.id, revokedAt: null } }), 0);
  } finally {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    const authEmails = [email, `inactive-${tag}@example.invalid`, `twofactor-${tag}@example.invalid`, `missing-${tag}@example.invalid`, `threshold-${tag}@example.invalid`];
    const allHashes = [accountSubjects.accountHash, accountSubjects.ipHash, ipOnlySubjects.accountHash, ipOnlySubjects.ipHash, thresholdSubjects.accountHash, thresholdSubjects.ipHash];
    if (observedIp) for (const item of authEmails) allHashes.push(rateLimitSubjects(item, observedIp).accountHash, rateLimitSubjects(item, observedIp).ipHash);
    await prisma.authRateLimit.deleteMany({ where: { subjectHash: { in: allHashes } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (roleIds.length) await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
    if (ownerIds.length) await prisma.productOwner.deleteMany({ where: { id: { in: ownerIds } } });
  }
});
