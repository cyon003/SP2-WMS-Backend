import { prisma } from "../../lib/prisma.js";
import { rateSubjectHash } from "./token.service.js";

const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const THRESHOLDS = { ACCOUNT: 5, IP: 20 } as const;
type Scope = keyof typeof THRESHOLDS;

export function rateLimitSubjects(email: string, ip: string) {
  return {
    accountHash: rateSubjectHash("ACCOUNT", email.trim().toLowerCase()),
    ipHash: rateSubjectHash("IP", ip),
  };
}

export async function isLoginRateLimited(subjects: ReturnType<typeof rateLimitSubjects>, now = new Date()): Promise<boolean> {
  const rows = await prisma.authRateLimit.findMany({
    where: { OR: [{ scope: "ACCOUNT", subjectHash: subjects.accountHash }, { scope: "IP", subjectHash: subjects.ipHash }] },
    select: { lockedUntil: true },
  });
  return rows.some((row) => row.lockedUntil && row.lockedUntil > now);
}

async function increment(scope: Scope, hash: string, now: Date) {
  await prisma.$transaction(async (tx) => {
    await tx.authRateLimit.upsert({
      where: { scope_subjectHash: { scope, subjectHash: hash } },
      create: { scope, subjectHash: hash, failedAttempts: 0, windowStartedAt: now },
      update: {},
    });
    await tx.$queryRaw`SELECT "rate_limit_id" FROM "auth_rate_limits" WHERE "scope" = ${scope} AND "subject_hash" = ${hash} FOR UPDATE`;
    const row = await tx.authRateLimit.findUniqueOrThrow({ where: { scope_subjectHash: { scope, subjectHash: hash } } });
    const reset = now.getTime() - row.windowStartedAt.getTime() >= WINDOW_MS;
    const attempts = (reset ? 0 : row.failedAttempts) + 1;
    await tx.authRateLimit.update({
      where: { id: row.id },
      data: {
        failedAttempts: attempts,
        windowStartedAt: reset ? now : row.windowStartedAt,
        lockedUntil: attempts >= THRESHOLDS[scope] ? new Date(now.getTime() + LOCK_MS) : null,
      },
    });
  });
}

export async function recordLoginFailure(subjects: ReturnType<typeof rateLimitSubjects>, now = new Date()) {
  await Promise.all([increment("ACCOUNT", subjects.accountHash, now), increment("IP", subjects.ipHash, now)]);
}

export async function clearLoginFailures(subjects: ReturnType<typeof rateLimitSubjects>) {
  await prisma.authRateLimit.deleteMany({ where: { scope: "ACCOUNT", subjectHash: subjects.accountHash } });
}
