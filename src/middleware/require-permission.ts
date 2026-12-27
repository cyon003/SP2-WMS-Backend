import type { NextFunction, Request, Response } from "express";

export function requirePermission(permissionName: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) return res.status(401).json({ error: { message: "Authentication required." } });
    if (!req.auth.permissions.includes(permissionName)) return res.status(403).json({ error: { message: "You do not have permission to perform this action." } });
    next();
  };
}
