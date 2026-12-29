import type { NextFunction, Request, Response } from "express";
import type { AuthService, Identity } from "../auth/service.js";

export type AuthContext = Pick<Identity, "id" | "roles" | "permissions" | "ownerIds"> & { userId: number };
declare global { namespace Express { interface Request { auth?: AuthContext } } }

export function authenticate(auth: AuthService) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const header = req.get("authorization") ?? "";
      const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header);
      if (!match) return res.status(401).json({ error: { message: "Authentication required." } });
      const identity = await auth.authenticate(match[1]);
      req.auth = { ...identity, userId: identity.id };
      next();
    } catch (error) { next(error); }
  };
}
