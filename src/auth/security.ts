import { randomBytes, createHash } from "node:crypto";
import * as argon2 from "argon2";
import { z } from "zod";
import { DomainError } from "../stage3/validation.js";
export { normalizeRole } from "./roles.js";
export const credential = () => randomBytes(32).toString("base64url");
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const tokenInput = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const emailInput = z.string().trim().toLowerCase().email().max(255);
export const passwordInput = z
  .string()
  .min(Number(process.env.AUTH_PASSWORD_MIN_LENGTH || 12))
  .max(128);
export const passwordOptions = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;
export const hashPassword = async (password: string) =>
  argon2.hash(passwordInput.parse(password), passwordOptions);
const dummy = argon2.hash(randomBytes(32).toString("hex"), passwordOptions);
export async function verifyPassword(hash: string | null, password: string) {
  try {
    return (await argon2.verify(hash || (await dummy), password)) && !!hash;
  } catch {
    return false;
  }
}
export const needsRehash = (hash: string) =>
  argon2.needsRehash(hash, passwordOptions);
export const unauthorized = () =>
  new DomainError(
    "UNAUTHENTICATED",
    "Sign-in is required or your session has expired.",
    401,
  );
export const invalidCredentials = () =>
  new DomainError(
    "INVALID_CREDENTIALS",
    "Email or password is incorrect, or this account cannot sign in.",
    401,
  );
export const warehouseMessage =
  "This account is intended for the SiamHub Warehouse PDA application. Please sign in using the Android PDA app.";
export type Channel = "WEB" | "ANDROID";
export interface SecurityConfig {
  origins: string[];
  secureCookies: boolean;
}
export function securityConfig(): SecurityConfig {
  const production = process.env.NODE_ENV === "production";
  const origins = (
    process.env.AUTH_ALLOWED_ORIGINS ||
    process.env.FRONTEND_URL ||
    (production ? "" : "http://localhost:5173")
  )
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  if (
    !origins.length ||
    origins.some((v) => {
      try {
        const u = new URL(v);
        return (
          u.origin !== v ||
          (production && u.protocol !== "https:") ||
          !["http:", "https:"].includes(u.protocol)
        );
      } catch {
        return true;
      }
    })
  )
    throw new Error(
      "Configure explicit AUTH_ALLOWED_ORIGINS; production requires HTTPS origins",
    );
  const min = Number(process.env.AUTH_PASSWORD_MIN_LENGTH || 12);
  if (!Number.isInteger(min) || min < 12 || min > 128)
    throw new Error("AUTH_PASSWORD_MIN_LENGTH must be 12–128");
  if (production && process.env.AUTH_DEV_RESET_DIR)
    throw new Error("Development reset delivery is forbidden in production");
  return {
    origins,
    secureCookies: production || process.env.AUTH_SECURE_COOKIES === "true",
  };
}
