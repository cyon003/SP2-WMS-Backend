import { Client } from "pg";
import { writeFile, readFile } from "node:fs/promises";
const [mode, file] = process.argv.slice(2);
if (!file) throw new Error("Supply a private export file path");
if (mode === "export") {
  if (!process.env.LEGACY_DATABASE_URL)
    throw new Error("LEGACY_DATABASE_URL required; source is read-only");
  const source = new Client({
    connectionString: process.env.LEGACY_DATABASE_URL,
  });
  await source.connect();
  try {
    await source.query("BEGIN READ ONLY");
    const foreign = await source.query(
      `SELECT conname FROM pg_constraint WHERE contype='f' AND confrelid='"User"'::regclass`,
    );
    if (foreign.rows.length)
      throw new Error(
        "External legacy references found. Agree explicit mapping/cutover plan before export; no automatic transfer allowed.",
      );
    const result = await source.query(
      'SELECT id,name,email,role,"createdAt","updatedAt" FROM "User" ORDER BY id',
    );
    await writeFile(file, JSON.stringify(result.rows, null, 2), {
      mode: 0o600,
      flag: "wx",
    });
    await source.query("COMMIT");
    console.log(`Exported ${result.rows.length} accounts; source unchanged.`);
  } finally {
    await source.end();
  }
} else if (mode === "import") {
  if (process.env.AUTH_CONFIRM_NEW_TARGET !== "true")
    throw new Error(
      "Explicit confirmation of a new, migrated target database is required",
    );
  const { prisma } = await import("../dist/lib/prisma.js");
  const { importLegacyUsers } = await import("../dist/auth/legacy.js");
  try {
    const result = await importLegacyUsers(
      prisma,
      JSON.parse(await readFile(file, "utf8")),
      JSON.parse(process.env.LEGACY_ROLE_MAP || "{}"),
    );
    console.log(
      `Imported ${result.imported} accounts. UUID mapping is retained in Users.legacy_id. Enrollment required.`,
    );
  } finally {
    await prisma.$disconnect();
  }
} else
  throw new Error(
    "Use export or import; never run legacy Stage 1 migration on populated source",
  );
