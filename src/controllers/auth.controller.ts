import type { CookieOptions, Request, Response } from "express";
import { changePassword, login, REFRESH_COOKIE_NAME, refreshSession, revokeAllSessions, revokeCurrentSession } from "../services/auth/auth.service.js";
import { AuthValidationError, AuthenticationError, RateLimitedError } from "../services/auth/auth.errors.js";
import { changePasswordSchema, loginSchema } from "../validation/auth.schemas.js";
import { getAuthUserView } from "../services/auth/user-view.service.js";

const COOKIE_PATH = "/api/auth";
export function refreshCookieOptions(): CookieOptions {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: COOKIE_PATH };
}
function cookieValue(req: Request, name: string): string | undefined {
  const item = req.headers.cookie?.split(";").map((entry) => entry.trim()).find((entry) => entry.startsWith(`${name}=`));
  if (!item) return undefined;
  try { return decodeURIComponent(item.slice(name.length + 1)); } catch { return undefined; }
}
function expectedOrigin() { return process.env.FRONTEND_URL || "http://localhost:5173"; }
function originAllowed(req: Request) { return req.get("origin") === expectedOrigin(); }
function sendFailure(res: Response, error: unknown) {
  if (error instanceof AuthValidationError) return res.status(400).json({ error: { message: error.message } });
  if (error instanceof RateLimitedError) return res.status(429).json({ error: { message: error.message } });
  if (error instanceof AuthenticationError) return res.status(401).json({ error: { message: error.message } });
  return res.status(500).json({ error: { message: "The request could not be completed." } });
}

export async function loginController(req: Request, res: Response) {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: { message: "Invalid sign-in request." } });
  try {
    const result = await login(parsed.data, req.socket.remoteAddress ?? "unknown");
    res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, { ...refreshCookieOptions(), expires: new Date(result.credentials.sessionExpiresAt) });
    return res.json(result.credentials);
  } catch (error) { return sendFailure(res, error); }
}

export async function refreshController(req: Request, res: Response) {
  if (!originAllowed(req)) return res.status(403).json({ error: { message: "Request origin is not allowed." } });
  const token = cookieValue(req, REFRESH_COOKIE_NAME);
  try {
    const result = await refreshSession(token ?? "");
    res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, { ...refreshCookieOptions(), expires: new Date(result.credentials.sessionExpiresAt) });
    return res.json(result.credentials);
  } catch (error) {
    res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions());
    return sendFailure(res, error);
  }
}

export async function meController(req: Request, res: Response) {
  const user = req.auth && await getAuthUserView(req.auth.userId);
  if (!user) return res.status(401).json({ error: { message: "Session is invalid or expired." } });
  return res.json({ user });
}

export async function logoutController(req: Request, res: Response) {
  if (!originAllowed(req)) return res.status(403).json({ error: { message: "Request origin is not allowed." } });
  const header = req.get("authorization") ?? "";
  const accessToken = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header)?.[1];
  await revokeCurrentSession(accessToken, cookieValue(req, REFRESH_COOKIE_NAME));
  res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions());
  return res.json({ ok: true });
}

export async function logoutAllController(req: Request, res: Response) {
  if (!originAllowed(req)) return res.status(403).json({ error: { message: "Request origin is not allowed." } });
  if (!req.auth) return res.status(401).json({ error: { message: "Authentication required." } });
  await revokeAllSessions(req.auth.userId);
  res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions());
  return res.json({ ok: true });
}

export async function changePasswordController(req: Request, res: Response) {
  if (!req.auth) return res.status(401).json({ error: { message: "Authentication required." } });
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: { message: "Invalid password change request." } });
  try {
    await changePassword(req.auth.userId, parsed.data.currentPassword, parsed.data.newPassword);
    res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions());
    return res.json({ ok: true });
  } catch (error) { return sendFailure(res, error); }
}
