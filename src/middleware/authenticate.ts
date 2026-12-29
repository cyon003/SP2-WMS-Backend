import { bearer } from "../auth/http.js";
import type { NextFunction, Request, Response } from "express";
import type { AuthService, Identity } from "../auth/service.js";

export type AuthContext = Pick<Identity, "id" | "roles" | "permissions" | "ownerIds"> & { userId: number };
declare global { namespace Express { interface Request { auth?: AuthContext } } }

export function authenticate(auth: AuthService) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token = bearer(req);
      if (!token) return res.status(401).json({ error: { message: "Authentication required." } });
      const identity = await auth.authenticate(token);
      req.auth = { ...identity, userId: identity.id };
      next();
    } catch (error) { next(error); }
  };
}
