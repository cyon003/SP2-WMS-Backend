import { createHmac } from "node:crypto";
export { credential as newOpaqueToken, digest as tokenHash } from "../../auth/security.js";

export function rateSubjectHash(scope: "ACCOUNT" | "IP", subject: string): string {
  const secret = process.env.AUTH_RATE_LIMIT_SECRET;
  if (!secret || secret.length < 32) throw new Error("AUTH_RATE_LIMIT_SECRET must be configured with at least 32 characters");
  return createHmac("sha256", secret).update(`${scope}\0${subject}`).digest("hex");
}
