import "dotenv/config";
import { prisma } from "../dist/lib/prisma.js";
import { seedCatalog } from "../dist/auth/catalog.js";
import { hashPassword, emailInput } from "../dist/auth/security.js";
const bootstrap = process.argv.includes("--bootstrap");
if (
  !bootstrap &&
  (process.env.NODE_ENV !== "development" ||
    process.env.AUTH_SEED_DEVELOPMENT !== "true")
)
  throw new Error("Explicit development seeding opt-in required");
const password =
  process.env[bootstrap ? "AUTH_BOOTSTRAP_PASSWORD" : "AUTH_SEED_PASSWORD"];
if (!password)
  throw new Error("Supply a strong password through the process environment");
const hash = await hashPassword(password);
try {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(31004, 1)::text`;
    await seedCatalog(tx);
    const roles = await tx.role.findMany();
    if (
      bootstrap &&
      (await tx.userRole.count({
        where: {
          role: { roleName: "ADMIN" },
          user: { status: "ACTIVE", passwordHash: { not: null } },
        },
      }))
    )
      throw new Error(
        "An active administrator already exists; bootstrap refused",
      );
    const names = bootstrap
      ? ["ADMIN"]
      : [
          "ADMIN",
          "SUPERVISOR",
          "OFFICE_STAFF",
          "WAREHOUSE_STAFF",
          "SELLER_A",
          "SELLER_B",
        ];
    for (const name of names) {
      const email = emailInput.parse(
        bootstrap
          ? process.env.AUTH_BOOTSTRAP_EMAIL
          : `${name.toLowerCase()}@${process.env.AUTH_SEED_EMAIL_DOMAIN || "example.invalid"}`,
      );
      if (await tx.user.findUnique({ where: { email } })) {
        if (bootstrap) throw new Error("Account exists; refusing to overwrite");
        continue;
      }
      const role = roles.find(
        (r) => r.roleName === (name.startsWith("SELLER") ? "SELLER" : name),
      );
      if (!role)
        throw new Error(
          "Canonical role missing; review existing role aliases before seeding",
        );
      const owner = name.startsWith("SELLER")
        ? await tx.productOwner.create({
            data: { ownerName: `Development ${name}` },
          })
        : null;
      await tx.user.create({
        data: {
          fullName: bootstrap ? "Administrator" : `Development ${name}`,
          email,
          passwordHash: hash,
          ownerId: owner?.id,
          userRoles: { create: { roleId: role.id } },
        },
      });
    }
  });
  console.log(
    "Account setup complete. Existing passwords were not overwritten.",
  );
} finally {
  await prisma.$disconnect();
}
