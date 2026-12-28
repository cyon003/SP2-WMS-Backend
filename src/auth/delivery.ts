import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ResetDelivery } from "./service.js";
/** Explicit local mailbox for isolated development only. Never logs credentials. */
export function developmentResetDelivery(): ResetDelivery | undefined {
  const directory = process.env.AUTH_DEV_RESET_DIR;
  if (!directory) return undefined;
  if (process.env.NODE_ENV !== "development" || !isAbsolute(directory))
    throw new Error(
      "Reset mailbox requires development mode and an absolute private directory",
    );
  return async (email, token) => {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(
      join(directory, `${randomUUID()}.json`),
      JSON.stringify({ email, token }),
      { mode: 0o600, flag: "wx" },
    );
  };
}
