import assert from "node:assert/strict";
import { after, test } from "node:test";
assert.equal(
  process.env.STAGE3_DATABASE_URL,
  "postgresql://stage3@127.0.0.1:55438/siamhub_stage3",
  "Use only the disposable authentication database",
);
process.env.DATABASE_URL = process.env.STAGE3_DATABASE_URL;
process.env.FRONTEND_URL = "http://localhost:5173";
const { PrismaClient } = await import("../dist/generated/prisma/client.js");
const { PrismaPg } = await import("@prisma/adapter-pg");
const { AuthService } = await import("../dist/auth/service.js");
const { AdminService } = await import("../dist/auth/admin.js");
const { seedCatalog, permissionCatalog } =
  await import("../dist/auth/catalog.js");
const { hashPassword, verifyPassword, digest, securityConfig } =
  await import("../dist/auth/security.js");
const { authorizedStage3 } = await import("../dist/auth/stage3.js");
const { importLegacyUsers } = await import("../dist/auth/legacy.js");
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.STAGE3_DATABASE_URL }),
});
after(() => db.$disconnect());
await seedCatalog(db);
const password = "Isolated-auth-fixture-2026!";
const hash = await hashPassword(password);
let sequence = 0;
async function fixture() {
  const suffix = `${Date.now()}-${++sequence}`;
  const delivery = [];
  const auth = new AuthService(db, async (email, token) => {
    delivery.push({ email, token });
  });
  const users = {};
  const owners = await Promise.all(
    ["A", "B"].map((n) =>
      db.productOwner.create({ data: { ownerName: `Auth ${n} ${suffix}` } }),
    ),
  );
  for (const name of [
    "ADMIN",
    "SUPERVISOR",
    "OFFICE_STAFF",
    "WAREHOUSE_STAFF",
    "SELLER_A",
    "SELLER_B",
  ]) {
    const role = await db.role.findUniqueOrThrow({
      where: { roleName: name.startsWith("SELLER") ? "SELLER" : name },
    });
    users[name] = await db.user.create({
      data: {
        fullName: name,
        email: `${name.toLowerCase()}-${suffix}@example.invalid`,
        passwordHash: hash,
        ownerId:
          name === "SELLER_A"
            ? owners[0].id
            : name === "SELLER_B"
              ? owners[1].id
              : null,
        userRoles: { create: { roleId: role.id } },
      },
    });
  }
  const login = (name = "ADMIN", channel = "WEB") =>
    auth.login({ email: users[name].email, password }, channel);
  return {
    auth,
    admin: new AdminService(auth),
    users,
    owners,
    delivery,
    login,
  };
}
const rejected = (fn, code) => assert.rejects(fn, (e) => e.code === code);

test("Argon2id salts, verification, length bounds, normalized login and safe profile", async () => {
  assert.match(hash, /^\$argon2id\$/);
  assert.notEqual(hash, await hashPassword(password));
  assert.equal(await verifyPassword(hash, password), true);
  assert.equal(await verifyPassword(hash, "incorrect"), false);
  await assert.rejects(() => hashPassword("short"));
  await assert.rejects(() => hashPassword("x".repeat(129)));
  const f = await fixture();
  const s = await f.auth.login(
    { email: `  ${f.users.ADMIN.email.toUpperCase()}  `, password },
    "WEB",
  );
  assert.equal(s.user.email, f.users.ADMIN.email);
  assert.ok(s.user.permissions.includes("users.assign_roles"));
  assert.equal(s.user.passwordHash, undefined);
  assert.equal(s.user.pinHash, undefined);
  const stored = await db.authSession.findUniqueOrThrow({
    where: { accessHash: digest(s.accessToken) },
    include: { refreshes: true },
  });
  assert.notEqual(stored.accessHash, s.accessToken);
  assert.equal(stored.refreshes[0].hash, digest(s.refreshToken));
  assert.ok(+stored.expiresAt - +stored.createdAt <= 7 * 86400000 + 1000);
});
test("invalid, unknown, inactive and unsupported two-factor accounts fail generically", async () => {
  const f = await fixture();
  for (const input of [
    { email: f.users.ADMIN.email, password: "wrong" },
    { email: `unknown-${Date.now()}@example.invalid`, password },
  ])
    await rejected(() => f.auth.login(input, "WEB"), "INVALID_CREDENTIALS");
  await db.user.update({
    where: { id: f.users.ADMIN.id },
    data: { status: "INACTIVE" },
  });
  await rejected(() => f.login(), "INVALID_CREDENTIALS");
  await db.user.update({
    where: { id: f.users.ADMIN.id },
    data: { status: "ACTIVE", twoFactorEnabled: true },
  });
  await rejected(() => f.login(), "INVALID_CREDENTIALS");
  await rejected(
    () => f.auth.login({ email: "bad", password }, "WEB"),
    "VALIDATION",
  );
});
test("web excludes warehouse-only identity; Android supports same account securely", async () => {
  const f = await fixture();
  await rejected(() => f.login("WAREHOUSE_STAFF"), "WRONG_CHANNEL");
  const mobile = await f.login("WAREHOUSE_STAFF", "ANDROID");
  assert.equal(
    (await f.auth.authenticate(mobile.accessToken)).channel,
    "ANDROID",
  );
  await rejected(
    () => f.auth.refresh(mobile.refreshToken, "WEB"),
    "UNAUTHENTICATED",
  );
});
test("opaque access credentials reject tampering, expiry, revoked and disabled accounts", async () => {
  const f = await fixture();
  const s = await f.login();
  await rejected(
    () => f.auth.authenticate(s.accessToken.slice(0, -1) + "!"),
    "UNAUTHENTICATED",
  );
  await rejected(() => f.auth.authenticate("x".repeat(43)), "UNAUTHENTICATED");
  await db.authSession.update({
    where: { accessHash: digest(s.accessToken) },
    data: { accessExpiresAt: new Date(0) },
  });
  await rejected(() => f.auth.authenticate(s.accessToken), "UNAUTHENTICATED");
  const restored = await f.auth.refresh(s.refreshToken, "WEB");
  await db.user.update({
    where: { id: f.users.ADMIN.id },
    data: { status: "INACTIVE" },
  });
  await rejected(
    () => f.auth.authenticate(restored.accessToken),
    "UNAUTHENTICATED",
  );
  await rejected(
    () => f.auth.refresh(restored.refreshToken, "WEB"),
    "UNAUTHENTICATED",
  );
});
test("refresh rotates, detects reuse, and revokes the entire family", async () => {
  const f = await fixture();
  const a = await f.login();
  const b = await f.auth.refresh(a.refreshToken, "WEB");
  assert.notEqual(a.refreshToken, b.refreshToken);
  await rejected(() => f.auth.authenticate(a.accessToken), "UNAUTHENTICATED");
  await rejected(
    () => f.auth.refresh(a.refreshToken, "WEB"),
    "UNAUTHENTICATED",
  );
  await rejected(() => f.auth.authenticate(b.accessToken), "UNAUTHENTICATED");
  await rejected(
    () => f.auth.refresh(b.refreshToken, "WEB"),
    "UNAUTHENTICATED",
  );
});
test("concurrent refresh is serialized and stale reuse fails closed", async () => {
  const f = await fixture();
  const a = await f.login();
  const result = await Promise.allSettled([
    f.auth.refresh(a.refreshToken, "WEB"),
    f.auth.refresh(a.refreshToken, "WEB"),
  ]);
  assert.equal(result.filter((r) => r.status === "fulfilled").length, 1);
  const success = result.find((r) => r.status === "fulfilled").value;
  await rejected(
    () => f.auth.authenticate(success.accessToken),
    "UNAUTHENTICATED",
  );
});
test("absolute and idle expiry, logout and logout-all revoke credentials", async () => {
  const f = await fixture();
  for (const field of ["expiresAt", "idleExpiresAt"]) {
    const s = await f.login();
    await db.authSession.update({
      where: { accessHash: digest(s.accessToken) },
      data: { [field]: new Date(0) },
    });
    await rejected(
      () => f.auth.refresh(s.refreshToken, "WEB"),
      "UNAUTHENTICATED",
    );
  }
  const a = await f.login(),
    b = await f.login();
  await f.auth.logout(a.accessToken);
  await rejected(() => f.auth.authenticate(a.accessToken), "UNAUTHENTICATED");
  assert.ok(await f.auth.authenticate(b.accessToken));
  const c = await f.login();
  await f.auth.logout(b.accessToken, true);
  await rejected(
    () => f.auth.refresh(c.refreshToken, "WEB"),
    "UNAUTHENTICATED",
  );
  const remembered = await f.auth.login(
    { email: f.users.ADMIN.email, password, remember: true },
    "WEB",
  );
  assert.ok(+remembered.sessionExpiresAt - Date.now() > 29 * 86400000);
});
test("password change checks current credential and revokes all sessions", async () => {
  const f = await fixture();
  const a = await f.login(),
    b = await f.login();
  await rejected(
    () =>
      f.auth.changePassword(a.accessToken, {
        currentPassword: "wrong",
        newPassword: password + "new",
      }),
    "INVALID_CREDENTIALS",
  );
  await f.auth.changePassword(a.accessToken, {
    currentPassword: password,
    newPassword: password + "new",
  });
  await rejected(
    () => f.auth.refresh(b.refreshToken, "WEB"),
    "UNAUTHENTICATED",
  );
  assert.ok(
    await f.auth.login(
      { email: f.users.ADMIN.email, password: password + "new" },
      "WEB",
    ),
  );
});
test("password reset is hashed, single use, expires and revokes sessions", async () => {
  const f = await fixture();
  const s = await f.login();
  await f.auth.requestReset(`nonexistent-${Date.now()}@example.invalid`);
  assert.equal(f.delivery.length, 0);
  await f.auth.requestReset(f.users.ADMIN.email);
  const token = f.delivery[0].token;
  assert.ok(
    await db.passwordReset.findUnique({ where: { hash: digest(token) } }),
  );
  await f.auth.resetPassword({ token, password: password + "reset" });
  await rejected(
    () => f.auth.resetPassword({ token, password }),
    "INVALID_RESET",
  );
  await rejected(() => f.auth.authenticate(s.accessToken), "UNAUTHENTICATED");
  await f.auth.requestReset(f.users.ADMIN.email);
  const t = f.delivery[1].token;
  await db.passwordReset.update({
    where: { hash: digest(t) },
    data: { expiresAt: new Date(0) },
  });
  await rejected(
    () => f.auth.resetPassword({ token: t, password }),
    "INVALID_RESET",
  );
});
test("persistent rate limiter enforces and expires limits", async () => {
  const f = await fixture();
  const key = `rate-${Date.now()}`;
  await f.auth.rateLimit(key, 2);
  await f.auth.rateLimit(key, 2);
  await rejected(() => f.auth.rateLimit(key, 2), "RATE_LIMITED");
  await db.authRateLimit.update({
    where: { key: digest(key) },
    data: { resetsAt: new Date(0) },
  });
  await f.auth.rateLimit(key, 2);
});
test("multi-role permissions are unioned and current grants are reloaded", async () => {
  const f = await fixture();
  const role = await db.role.findUniqueOrThrow({
    where: { roleName: "OFFICE_STAFF" },
  });
  await db.userRole.create({
    data: { userId: f.users.SUPERVISOR.id, roleId: role.id },
  });
  const s = await f.login("SUPERVISOR");
  assert.ok(s.user.permissions.includes("receiving.create"));
  assert.ok(s.user.permissions.includes("receiving.approve"));
  assert.equal(s.user.roles.length, 2);
  await db.userRole.delete({
    where: {
      userId_roleId: { userId: f.users.SUPERVISOR.id, roleId: role.id },
    },
  });
  assert.equal(
    (await f.auth.authenticate(s.accessToken)).permissions.includes(
      "receiving.create",
    ),
    false,
  );
});
test("user creation requires grant authority; enrollment and case-insensitive uniqueness", async () => {
  const f = await fixture();
  const admin = await f.login(),
    office = await f.login("OFFICE_STAFF");
  const role = await db.role.findUniqueOrThrow({
    where: { roleName: "SELLER" },
  });
  const body = {
    fullName: "Invited",
    email: `invite-${Date.now()}@example.invalid`,
    roleIds: [role.id],
    ownerId: f.owners[0].id,
  };
  await rejected(
    () => f.admin.createUser(office.accessToken, body),
    "FORBIDDEN",
  );
  const invited = await f.admin.createUser(admin.accessToken, body);
  assert.equal(invited.status, "ENROLLMENT_REQUIRED");
  assert.equal(
    (await db.user.findUnique({ where: { id: invited.id } })).passwordHash,
    null,
  );
  await assert.rejects(() =>
    f.admin.createUser(admin.accessToken, {
      ...body,
      email: body.email.toUpperCase(),
    }),
  );
  await f.auth.requestReset(invited.email);
  await f.auth.resetPassword({ token: f.delivery[0].token, password });
  assert.equal(
    (await f.auth.login({ email: invited.email, password }, "WEB")).user.status,
    "ACTIVE",
  );
});
test("last administrator protection, role separation and owner validation", async () => {
  const f = await fixture();
  const s = await f.login();
  const adminRole = await db.role.findUniqueOrThrow({
    where: { roleName: "ADMIN" },
  });
  const others = await db.user.findMany({
    where: {
      id: { not: f.users.ADMIN.id },
      status: "ACTIVE",
      userRoles: { some: { roleId: adminRole.id } },
    },
    select: { id: true },
  });
  await db.user.updateMany({
    where: { id: { in: others.map((u) => u.id) } },
    data: { status: "INACTIVE" },
  });
  try {
    await rejected(
      () =>
        f.admin.status(s.accessToken, f.users.ADMIN.id, { status: "INACTIVE" }),
      "LAST_ADMIN",
    );
    assert.equal(
      (await db.user.findUnique({ where: { id: f.users.ADMIN.id } })).status,
      "ACTIVE",
    );
  } finally {
    await db.user.updateMany({
      where: { id: { in: others.map((u) => u.id) } },
      data: { status: "ACTIVE" },
    });
  }
  const sellerRole = await db.role.findUniqueOrThrow({
    where: { roleName: "SELLER" },
  });
  await rejected(
    () =>
      f.admin.assignRoles(s.accessToken, f.users.SELLER_A.id, {
        roleIds: [sellerRole.id, adminRole.id],
      }),
    "VALIDATION",
  );
  await rejected(
    () => f.admin.owners(s.accessToken, f.users.SELLER_A.id, { ownerIds: [] }),
    "VALIDATION",
  );
  await rejected(
    () =>
      f.admin.rolePermissions(s.accessToken, adminRole.id, { permissions: [] }),
    "LAST_ADMIN",
  );
});
test("seller isolation applies to inventory aggregates, IDs and owner options", async () => {
  const f = await fixture();
  const a = await f.login("SELLER_A"),
    b = await f.login("SELLER_B");
  await db.product.create({
    data: { ownerId: f.owners[0].id, sku: "A", productName: "A", unit: "unit" },
  });
  const foreign = await db.product.create({
    data: { ownerId: f.owners[1].id, sku: "B", productName: "B", unit: "unit" },
  });
  const ga = await authorizedStage3(f.auth, a.accessToken),
    gb = await authorizedStage3(f.auth, b.accessToken);
  assert.equal((await ga.service.inventory(ga.actor)).summary.products, 1);
  assert.equal((await gb.service.inventory(gb.actor)).summary.products, 1);
  assert.equal(
    (await ga.service.inventory(ga.actor, { search: "B" })).rows.length,
    0,
  );
  await rejected(
    () => ga.service.inventory(ga.actor, { ownerId: f.owners[1].id }),
    "FORBIDDEN",
  );
  assert.equal(
    (await ga.service.movements(ga.actor, { productId: foreign.id })).rows
      .length,
    0,
  );
  assert.deepEqual(
    (await f.admin.ownerOptions(a.accessToken)).map((o) => o.id),
    [f.owners[0].id],
  );
  await rejected(
    () => f.admin.getUser(a.accessToken, f.users.SELLER_B.id),
    "FORBIDDEN",
  );
});
test("Stage 3 gateway verifies actors, assignment permissions and audit attribution", async () => {
  const f = await fixture();
  const office = await f.login("OFFICE_STAFF"),
    seller = await f.login("SELLER_A");
  const warehouse = await db.warehouse.create({
    data: { warehouseName: "Auth fixture" },
  });
  await db.product.create({
    data: {
      ownerId: f.owners[0].id,
      sku: "AUTH",
      productName: "Auth",
      unit: "unit",
    },
  });
  const g = await authorizedStage3(f.auth, office.accessToken);
  const input = {
    ownerId: f.owners[0].id,
    warehouseId: warehouse.id,
    referenceNo: `AUTH-${Date.now()}`,
    items: [{ sku: "AUTH", expectedQuantity: 5 }],
  };
  const receipt = await g.service.createReceipt(
    g.actor,
    `auth-create-${Date.now()}`,
    input,
  );
  await rejected(
    () =>
      g.service.assignReceipt(
        g.actor,
        `auth-assign-${Date.now()}`,
        receipt.id,
        f.users.WAREHOUSE_STAFF.id,
      ),
    "FORBIDDEN",
  );
  await rejected(
    () =>
      g.service.createReceipt(
        { userId: f.users.ADMIN.id },
        `auth-forge-${Date.now()}`,
        input,
      ),
    "FORBIDDEN",
  );
  const sg = await authorizedStage3(f.auth, seller.accessToken);
  await rejected(
    () =>
      sg.service.adjust(sg.actor, `auth-adjust-${Date.now()}`, {
        productId: 1,
        locationId: 1,
        lotId: null,
        quantity: 1,
        direction: "IN",
        reason: "test",
      }),
    "FORBIDDEN",
  );
  assert.ok(
    await db.auditLog.findFirst({
      where: {
        userId: f.users.OFFICE_STAFF.id,
        recordId: receipt.id,
        actionType: "RECEIPT_CREATED",
      },
    }),
  );
  await f.auth.logout(office.accessToken);
  await rejected(() => g.service.listReceipts(g.actor), "UNAUTHENTICATED");
});
test("legacy side-by-side import preserves identity metadata, requires enrollment, rolls back invalid batches", async () => {
  const suffix = Date.now();
  const row = {
    id: `legacy-uuid-${suffix}`,
    name: "Legacy",
    email: `legacy-${suffix}@example.invalid`,
    role: "OLD_OFFICE",
    createdAt: "2020-01-01T00:00:00Z",
    updatedAt: "2021-01-01T00:00:00Z",
  };
  const result = await importLegacyUsers(db, [row], {
    OLD_OFFICE: "OFFICE_STAFF",
  });
  assert.equal(result.imported, 1);
  const u = await db.user.findUniqueOrThrow({ where: { legacyId: row.id } });
  assert.equal(u.passwordHash, null);
  assert.equal(u.status, "ENROLLMENT_REQUIRED");
  assert.equal(u.legacyRole, row.role);
  assert.equal(
    u.legacyUpdatedAt.toISOString(),
    row.updatedAt.replace("Z", ".000Z"),
  );
  assert.equal(
    (await importLegacyUsers(db, [row], { OLD_OFFICE: "OFFICE_STAFF" }))
      .imported,
    0,
  );
  const fresh = { ...row, id: row.id + "x", email: "x" + row.email };
  await rejected(
    () =>
      importLegacyUsers(
        db,
        [
          fresh,
          {
            ...fresh,
            id: fresh.id + "y",
            email: "y" + fresh.email,
            role: "UNKNOWN",
          },
        ],
        { OLD_OFFICE: "OFFICE_STAFF" },
      ),
    "LEGACY_ROLE",
  );
  assert.equal(
    await db.user.findUnique({ where: { legacyId: fresh.id } }),
    null,
  );
});
test("security audit is append-only and contains no submitted credentials", async () => {
  const f = await fixture();
  await f.login();
  const logs = await db.auditLog.findMany({
    where: { tableName: "security", userId: f.users.ADMIN.id },
  });
  assert.ok(logs.length);
  const text = JSON.stringify(logs);
  assert.equal(text.includes(password), false);
  assert.equal(text.includes("argon2"), false);
  await assert.rejects(() =>
    db.auditLog.update({
      where: { id: logs[0].id },
      data: { actionType: "tampered" },
    }),
  );
});
test("production configuration rejects missing HTTPS origins and development reset transport", () => {
  const saved = { ...process.env };
  try {
    process.env.NODE_ENV = "production";
    delete process.env.AUTH_ALLOWED_ORIGINS;
    process.env.FRONTEND_URL = "http://localhost:5173";
    assert.throws(() => securityConfig());
    process.env.AUTH_ALLOWED_ORIGINS = "https://warehouse.example";
    process.env.AUTH_DEV_RESET_DIR = "/tmp/reset";
    assert.throws(() => securityConfig());
    delete process.env.AUTH_DEV_RESET_DIR;
    assert.equal(securityConfig().secureCookies, true);
  } finally {
    for (const k of Object.keys(process.env))
      if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test("HTTP contract enforces cookie attributes, CSRF, safe errors and protected admin routes", async () => {
  const f = await fixture();
  const { createApp } = await import("../dist/app.js");
  const server = createApp(
    { checkDatabase: async () => [], checkAI: async () => ({}) },
    f.auth,
  ).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const post = (path, body, headers = {}) =>
      fetch(base + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    assert.equal((await fetch(base + "/api/users")).status, 401);
    assert.equal(
      (await post("/api/auth/login", { email: f.users.ADMIN.email, password }))
        .status,
      403,
    );
    const web = { Origin: "http://localhost:5173", "X-SiamHub-Client": "web" };
    const login = await post(
      "/api/auth/login",
      { email: f.users.ADMIN.email, password },
      web,
    );
    assert.equal(login.status, 200);
    const body = await login.json();
    assert.equal(body.refreshToken, undefined);
    const setCookie = login.headers.get("set-cookie");
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    assert.match(setCookie, /Path=\/api\/auth/);
    const cookie = setCookie.split(";")[0];
    const me = await fetch(base + "/api/auth/me", {
      headers: { Authorization: `Bearer ${body.accessToken}` },
    });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.passwordHash, undefined);
    assert.equal(
      (
        await post(
          "/api/auth/refresh",
          {},
          { ...web, Origin: "https://evil.example", Cookie: cookie },
        )
      ).status,
      403,
    );
    const refresh = await post(
      "/api/auth/refresh",
      {},
      { ...web, Cookie: cookie },
    );
    assert.equal(refresh.status, 200);
    const renewed = await refresh.json();
    assert.notEqual(renewed.accessToken, body.accessToken);
    const users = await fetch(base + "/api/users", {
      headers: { Authorization: `Bearer ${renewed.accessToken}` },
    });
    assert.equal(users.status, 200);
    assert.equal(
      JSON.stringify(await users.json()).includes("passwordHash"),
      false,
    );
    const unknown = await post(
      "/api/auth/forgot-password",
      { email: `missing-http-${Date.now()}@example.invalid` },
      web,
    );
    const known = await post(
      "/api/auth/forgot-password",
      { email: f.users.ADMIN.email },
      web,
    );
    assert.deepEqual(await known.json(), await unknown.json());
    const mobile = await post(
      "/api/auth/login",
      { email: f.users.WAREHOUSE_STAFF.email, password },
      { "X-SiamHub-Client": "android" },
    );
    assert.equal(mobile.status, 200);
    assert.ok((await mobile.json()).refreshToken);
    assert.equal(mobile.headers.get("set-cookie"), null);
    assert.equal(
      (
        await post(
          "/api/auth/login",
          { email: f.users.ADMIN.email, password, role: "ADMIN" },
          web,
        )
      ).status,
      422,
    );
    assert.equal(
      (await post("/api/auth/login", { padding: "x".repeat(20000) }, web))
        .status,
      413,
    );
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("Socket.IO rejects anonymous clients, isolates seller rooms and rechecks revocation", async () => {
  const { createServer } = await import("node:http");
  const { Server } = await import("socket.io");
  const { io: client } = await import("socket.io-client");
  const { secureSockets } = await import("../dist/auth/socket.js");
  const f = await fixture();
  const a = await f.login("SELLER_A");
  const http = createServer();
  const io = new Server(http);
  secureSockets(io, f.auth);
  await new Promise((r) => http.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${http.address().port}`;
  const anonymous = client(base, { autoConnect: false, reconnection: false });
  const seller = client(base, {
    autoConnect: false,
    reconnection: false,
    auth: { accessToken: a.accessToken },
  });
  const event = (socket, name) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out: ${name}`)),
        3000,
      );
      socket.once(name, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
    });
  try {
    const denied = event(anonymous, "connect_error");
    anonymous.connect();
    assert.match((await denied).message, /Authentication required/);
    const connected = event(seller, "connection:ready");
    seller.connect();
    await connected;
    const serverSocket = io.of("/").sockets.get(seller.id);
    assert.ok(serverSocket);
    // Server-owned test acknowledgement occurs after the auth packet middleware.
    serverSocket.on("check", (callback) => callback([...serverSocket.rooms]));
    const rooms = await seller.timeout(3000).emitWithAck("check");
    assert.ok(rooms.includes(`owner:${f.owners[0].id}`));
    assert.equal(rooms.includes(`owner:${f.owners[1].id}`), false);
    seller.emit("join", `owner:${f.owners[1].id}`);
    const after = await seller.timeout(3000).emitWithAck("check");
    assert.equal(after.includes(`owner:${f.owners[1].id}`), false);
    await f.auth.logout(a.accessToken);
    const disconnected = event(seller, "disconnect");
    seller.emit("check", () => {});
    await disconnected;
    assert.equal(seller.connected, false);
  } finally {
    anonymous.disconnect();
    seller.disconnect();
    await new Promise((r) => io.close(r));
  }
});

test("populated legacy database probe preserves rows on failure and transfers into the new schema", async () => {
  const { Client } = await import("pg");
  const { readFile } = await import("node:fs/promises");
  const source = new Client({
    connectionString: process.env.STAGE3_DATABASE_URL,
  });
  await source.connect();
  const schema = `legacy_probe_${Date.now()}`;
  try {
    await source.query(`CREATE SCHEMA ${schema}`);
    await source.query(`SET search_path TO ${schema}`);
    await source.query(
      await readFile(
        new URL(
          "../prisma/migrations/20261109181417_init/migration.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const row = {
      id: `uuid-${schema}`,
      name: "Preserved legacy",
      email: `${schema}@example.invalid`,
      role: "STAFF",
      createdAt: new Date("2020-01-01"),
      updatedAt: new Date("2021-01-01"),
    };
    await source.query(
      'INSERT INTO "User" (id,name,email,role,"createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,$6)',
      Object.values(row),
    );
    const before = (await source.query('SELECT * FROM "User"')).rows;
    await source.query("BEGIN");
    const original = await readFile(
      new URL(
        "../prisma/migrations/20261129160231_stage1_user_rbac_audit_approval/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    await assert.rejects(
      () => source.query(original),
      (e) => e.code === "23502",
    );
    await source.query("ROLLBACK");
    assert.deepEqual((await source.query('SELECT * FROM "User"')).rows, before);
    const imported = await importLegacyUsers(db, before, {
      STAFF: "OFFICE_STAFF",
    });
    assert.equal(imported.imported, 1);
    assert.deepEqual((await source.query('SELECT * FROM "User"')).rows, before);
    await source.query(
      'CREATE TABLE legacy_reference (user_id TEXT REFERENCES "User"(id))',
    );
    assert.equal(
      (
        await source.query(
          `SELECT conname FROM pg_constraint WHERE contype='f' AND confrelid='"User"'::regclass`,
        )
      ).rowCount,
      1,
    );
  } finally {
    await source.end();
  }
});

test("delegated account managers cannot take over or modify more privileged accounts", async () => {
  const f = await fixture();
  const grants = await db.permission.findMany({
    where: {
      permissionName: {
        in: ["users.update", "users.deactivate", "users.assign_roles"],
      },
    },
  });
  const role = await db.role.create({
    data: {
      roleName: `LIMITED_${Date.now()}`,
      rolePermissions: { create: grants.map((p) => ({ permissionId: p.id })) },
    },
  });
  await db.userRole.deleteMany({ where: { userId: f.users.OFFICE_STAFF.id } });
  await db.userRole.create({
    data: { userId: f.users.OFFICE_STAFF.id, roleId: role.id },
  });
  const session = await f.login("OFFICE_STAFF");
  await rejected(
    () =>
      f.admin.updateUser(session.accessToken, f.users.ADMIN.id, {
        fullName: "Changed",
        email: "takeover@example.invalid",
      }),
    "FORBIDDEN",
  );
  await rejected(
    () =>
      f.admin.status(session.accessToken, f.users.ADMIN.id, {
        status: "INACTIVE",
      }),
    "FORBIDDEN",
  );
  await rejected(
    () =>
      f.admin.assignRoles(session.accessToken, f.users.ADMIN.id, {
        roleIds: [role.id],
      }),
    "FORBIDDEN",
  );
  await rejected(
    () =>
      f.admin.run(session.accessToken, "users.update", (tx) =>
        f.admin.manageableUser(tx, session.accessToken, f.users.ADMIN.id),
      ),
    "FORBIDDEN",
  );
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: f.users.ADMIN.id } }))
      .email,
    f.users.ADMIN.email,
  );
});

test("user list searches database IDs, formatted IDs, names and emails without exposing credentials", async () => {
  const f = await fixture(),
    session = await f.login();
  for (const search of [
    String(f.users.ADMIN.id),
    `USR-${String(f.users.ADMIN.id).padStart(3, "0")}`,
    `  usr-${f.users.ADMIN.id}  `,
    f.users.ADMIN.email,
  ]) {
    const result = await f.admin.listUsers(session.accessToken, { search });
    assert.equal(result.total, 1);
    assert.equal(result.rows[0].id, f.users.ADMIN.id);
    assert.equal(result.rows[0].hasPassword, true);
    assert.equal(result.rows[0].passwordHash, undefined);
  }
  await db.user.update({
    where: { id: f.users.ADMIN.id },
    data: { fullName: `Unique manager ${f.users.ADMIN.id}` },
  });
  assert.equal(
    (
      await f.admin.listUsers(session.accessToken, {
        search: `Unique manager ${f.users.ADMIN.id}`,
      })
    ).total,
    1,
  );
  assert.equal(
    (
      await f.admin.listUsers(session.accessToken, {
        search: "USR-99999999999999999",
      })
    ).total,
    0,
  );
});
test("combined user edit is atomic, preserves multi-role ownership rules and revokes sessions", async () => {
  const f = await fixture(),
    admin = await f.login(),
    seller = await f.login("SELLER_A");
  const before = await db.user.findUniqueOrThrow({
    where: { id: f.users.SELLER_A.id },
  });
  const adminRole = await db.role.findUniqueOrThrow({
    where: { roleName: "ADMIN" },
  });
  const sellerRole = await db.role.findUniqueOrThrow({
    where: { roleName: "SELLER" },
  });
  await rejected(
    () =>
      f.admin.updateUser(admin.accessToken, before.id, {
        fullName: "Must roll back",
        email: before.email,
        roleIds: [adminRole.id, sellerRole.id],
        ownerId: f.owners[1].id,
      }),
    "VALIDATION",
  );
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: before.id } })).fullName,
    before.fullName,
  );
  await f.admin.updateUser(admin.accessToken, before.id, {
    fullName: "Updated seller",
    email: `updated-${before.id}@example.invalid`,
    roleIds: [sellerRole.id],
    ownerId: f.owners[1].id,
    status: "ACTIVE",
  });
  const after = await db.user.findUniqueOrThrow({ where: { id: before.id } });
  assert.equal(after.fullName, "Updated seller");
  assert.equal(after.ownerId, f.owners[1].id);
  assert.equal(after.passwordHash, before.passwordHash);
  await rejected(
    () => f.auth.authenticate(seller.accessToken),
    "UNAUTHENTICATED",
  );
  const office = await f.login("OFFICE_STAFF");
  await rejected(
    () =>
      f.admin.updateUser(office.accessToken, before.id, {
        fullName: "Denied",
        email: after.email,
      }),
    "FORBIDDEN",
  );
});
test("soft deletion preserves account relationships, denies login, revokes refresh, and supports restoration", async () => {
  const f = await fixture(),
    admin = await f.login(),
    seller = await f.login("SELLER_A");
  const target = f.users.SELLER_A;
  const warehouse = await db.warehouse.create({
    data: { warehouseName: `Preserved warehouse ${target.id}` },
  });
  const receipt = await db.goodsReceipt.create({
    data: {
      ownerId: target.ownerId,
      warehouseId: warehouse.id,
      createdById: f.users.ADMIN.id,
      referenceNo: `PRESERVE-${target.id}`,
    },
  });
  const audit = await db.auditLog.create({
    data: {
      userId: target.id,
      actionType: "HISTORY_PROBE",
      tableName: "security",
      recordId: target.id,
    },
  });
  const rolesBefore = await db.userRole.count({ where: { userId: target.id } });
  await f.admin.status(admin.accessToken, target.id, { status: "INACTIVE" });
  const preserved = await db.user.findUniqueOrThrow({
    where: { id: target.id },
  });
  assert.equal(preserved.ownerId, target.ownerId);
  assert.deepEqual(
    await db.goodsReceipt.findUniqueOrThrow({ where: { id: receipt.id } }),
    receipt,
  );
  assert.deepEqual(
    await db.auditLog.findUniqueOrThrow({ where: { id: audit.id } }),
    audit,
  );
  assert.equal(
    await db.userRole.count({ where: { userId: target.id } }),
    rolesBefore,
  );
  await rejected(() => f.login("SELLER_A"), "INVALID_CREDENTIALS");
  await rejected(
    () => f.auth.authenticate(seller.accessToken),
    "UNAUTHENTICATED",
  );
  await rejected(
    () => f.auth.refresh(seller.refreshToken, "WEB"),
    "UNAUTHENTICATED",
  );
  await f.admin.status(admin.accessToken, target.id, { status: "ACTIVE" });
  assert.ok(await f.login("SELLER_A"));
  await rejected(
    () =>
      f.admin.status(admin.accessToken, f.users.ADMIN.id, {
        status: "INACTIVE",
      }),
    "SELF_DEACTIVATION",
  );
  await rejected(
    () =>
      f.admin.updateUser(admin.accessToken, f.users.ADMIN.id, {
        fullName: "Self",
        email: f.users.ADMIN.email,
        status: "INACTIVE",
      }),
    "SELF_DEACTIVATION",
  );
  const role = await db.role.findUniqueOrThrow({
    where: { roleName: "OFFICE_STAFF" },
  });
  const pending = await f.admin.createUser(admin.accessToken, {
    fullName: "Pending user",
    email: `pending-${Date.now()}@example.invalid`,
    roleIds: [role.id],
  });
  assert.equal(pending.hasPassword, false);
  await f.admin.status(admin.accessToken, pending.id, { status: "INACTIVE" });
  await f.admin.status(admin.accessToken, pending.id, {
    status: "ENROLLMENT_REQUIRED",
  });
  assert.equal(
    (await f.admin.getUser(admin.accessToken, pending.id)).status,
    "ENROLLMENT_REQUIRED",
  );
});
test("reset delivery reports unconfigured or failed transport and invalidates failed links", async () => {
  const f = await fixture();
  const noDelivery = new AuthService(db);
  assert.equal(
    await noDelivery.requestReset(f.users.ADMIN.email),
    "not_configured",
  );
  assert.equal(
    await db.passwordReset.count({ where: { userId: f.users.ADMIN.id } }),
    0,
  );
  let issued;
  const failed = new AuthService(db, async (_email, token) => {
    issued = token;
    throw Error("Unavailable");
  });
  assert.equal(await failed.requestReset(f.users.ADMIN.email), "failed");
  assert.ok(issued);
  await rejected(
    () => failed.resetPassword({ token: issued, password }),
    "INVALID_RESET",
  );
  assert.equal(await f.auth.requestReset(f.users.ADMIN.email), "accepted");
  assert.equal(f.delivery.length, 1);
});
