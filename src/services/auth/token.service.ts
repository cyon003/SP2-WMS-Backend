import { createHash, createHmac, randomBytes } from "node:crypto";

export function newOpaqueToken(): string { return randomBytes(32).toString("base64url"); }
export function tokenHash(token: string): string { return createHash("sha256").update(token).digest("hex"); }
export function rateSubjectHash(scope: "ACCOUNT" | "IP", subject: string): string {
  const secret = process.env.AUTH_RATE_LIMIT_SECRET;
  if (!secret || secret.length < 32) throw new Error("AUTH_RATE_LIMIT_SECRET must be configured with at least 32 characters");
  return createHmac("sha256", secret).update(`${scope}\0${subject}`).digest("hex");
}
