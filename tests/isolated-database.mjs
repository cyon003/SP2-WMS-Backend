import assert from "node:assert/strict";

// Run before any app imports load dotenv or construct a Prisma adapter.
const target = process.env.STAGE3_DATABASE_URL;
assert.match(target ?? "", /^postgresql:\/\/stage3@127\.0\.0\.1:55438\/siamhub_(?:stage3|review[0-9]+)$/,
  "Set STAGE3_DATABASE_URL to a dedicated isolated database on the local rehearsal server");
process.env.DATABASE_URL = target;
process.env.FRONTEND_URL = "http://localhost:5173";
