import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
const VERSION = "scrypt-v1";
const N = 32768;
const R = 8;
const P = 1;
const KEY_BYTES = 64;
const MAXMEM = 64 * 1024 * 1024;

function derive(password: string, salt: Buffer, keyLength: number, options: { N: number; r: number; p: number; maxmem: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCallback(password, salt, keyLength, options, (error, key) => error ? reject(error) : resolve(key as Buffer)));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await derive(password, salt, KEY_BYTES, { N, r: R, p: P, maxmem: MAXMEM });
  return [VERSION, N, R, P, salt.toString("base64url"), derived.toString("base64url")].join("$");
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const parts = encoded.split("$");
  if (parts.length !== 6 || parts[0] !== VERSION) return false;
  const [, nRaw, rRaw, pRaw, saltRaw, keyRaw] = parts;
  const n = Number(nRaw), r = Number(rRaw), p = Number(pRaw);
  if (n !== N || r !== R || p !== P) return false;
  try {
    const salt = Buffer.from(saltRaw, "base64url");
    const expected = Buffer.from(keyRaw, "base64url");
    if (salt.length !== 16 || expected.length !== KEY_BYTES) return false;
    const actual = await derive(password, salt, expected.length, { N: n, r, p, maxmem: MAXMEM });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export async function burnPasswordCheck(password: string): Promise<void> {
  const dummySalt = Buffer.alloc(16, 0x5a);
  await derive(password, dummySalt, KEY_BYTES, { N, r: R, p: P, maxmem: MAXMEM });
}
