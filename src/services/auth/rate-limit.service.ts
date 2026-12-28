import { prisma } from "../../lib/prisma.js";
import { rateSubjectHash } from "./token.service.js";

const WINDOW_MS = 15 * 60 * 1000;
const THRESHOLDS = { ACCOUNT: 5, IP: 20 } as const;
type Scope = keyof typeof THRESHOLDS;

export function rateLimitSubjects(email: string, ip: string) {
  return { accountHash: rateSubjectHash("ACCOUNT", email.trim().toLowerCase()), ipHash: rateSubjectHash("IP", ip) };
}
const keyFor = (scope: Scope, hash: string) => rateSubjectHash(scope, hash);
export async function isLoginRateLimited(subjects: ReturnType<typeof rateLimitSubjects>, now = new Date()) {
  const keys = [keyFor("ACCOUNT", subjects.accountHash), keyFor("IP", subjects.ipHash)];
  const rows = await prisma.authRateLimit.findMany({ where: { key: { in: keys } } });
  return rows.some((row) => row.count >= THRESHOLDS.ACCOUNT && row.resetsAt > now);
}
async function increment(scope: Scope, hash: string, now: Date) {
  const key = keyFor(scope, hash);
  const current = await prisma.authRateLimit.findUnique({ where: { key } });
  const expired = !current || current.resetsAt <= now;
  const count = expired ? 1 : current.count + 1;
  await prisma.authRateLimit.upsert({
    where: { key },
    create: { key, count, resetsAt: new Date(now.getTime() + WINDOW_MS) },
    update: { count, ...(expired ? { resetsAt: new Date(now.getTime() + WINDOW_MS) } : {}) },
  });
}
export async function recordLoginFailure(subjects: ReturnType<typeof rateLimitSubjects>, now = new Date()) {
  await Promise.all([increment("ACCOUNT", subjects.accountHash, now), increment("IP", subjects.ipHash, now)]);
}
export async function clearLoginFailures(subjects: ReturnType<typeof rateLimitSubjects>) {
  await prisma.authRateLimit.deleteMany({ where: { key: keyFor("ACCOUNT", subjects.accountHash) } });
}
