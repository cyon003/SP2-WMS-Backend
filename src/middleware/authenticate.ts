import type { NextFunction, Request, Response } from "express";
import { resolveAccessToken } from "../services/auth/auth.service.js";
import { getAuthUserView } from "../services/auth/user-view.service.js";

export type AuthContext = { userId: number; sessionId: number; roles: string[]; permissions: string[]; ownerIds: number[] };
declare global { namespace Express { interface Request { auth?: AuthContext } } }

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.get("authorization") ?? "";
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header);
    if (!match) return res.status(401).json({ error: { message: "Authentication required." } });
    const resolved = await resolveAccessToken(match[1]);
    if (!resolved) return res.status(401).json({ error: { message: "Session is invalid or expired." } });
    const user = await getAuthUserView(resolved.userId);
    if (!user) return res.status(401).json({ error: { message: "Session is invalid or expired." } });
    req.auth = { userId: user.id, sessionId: resolved.sessionId, roles: user.roles, permissions: user.permissions, ownerIds: user.ownerIds };
    next();
  } catch (error) { next(error); }
}
