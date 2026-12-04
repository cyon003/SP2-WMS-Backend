import { Router } from "express";
import type {
  Request,
  Response,
  NextFunction,
  ErrorRequestHandler,
} from "express";
import { Prisma } from "../generated/prisma/client.js";
import { AuthService, allowed, securityAudit } from "./service.js";
import type { Identity } from "./service.js";
import { AdminService } from "./admin.js";
import { securityConfig, unauthorized } from "./security.js";
import type { Channel } from "./security.js";
import { DomainError, parse, id, requireThat } from "../stage3/validation.js";
import { z } from "zod";
export const bearer = (req: Request) =>
  /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get("authorization") || "")?.[1] ||
  "";
export const authenticate =
  (auth: AuthService) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.locals.identity = await auth.authenticate(bearer(req));
      next();
    } catch (e) {
      next(e);
    }
  };
export const requirePermission =
  (permission: string) =>
  (_req: Request, res: Response, next: NextFunction) => {
    try {
      allowed(res.locals.identity as Identity, permission);
      next();
    } catch (e) {
      next(e);
    }
  };
export const requireAnyPermission =
  (permissions: string[]) =>
  (_req: Request, res: Response, next: NextFunction) => {
    try {
      requireThat(
        permissions.some((p) =>
          (res.locals.identity as Identity).permissions.includes(p),
        ),
        "Permission denied",
        "FORBIDDEN",
        403,
      );
      next();
    } catch (e) {
      next(e);
    }
  };
export function requireOwnerAccess(actor: Identity, ownerId: number) {
  if (actor.roles.includes("SELLER"))
    requireThat(
      actor.ownerIds.includes(ownerId),
      "Resource not found",
      "NOT_FOUND",
      404,
    );
}
export function requireAssignedTask(actor: Identity, assignedToId: number) {
  if (
    actor.roles.includes("WAREHOUSE_STAFF") &&
    !actor.roles.some((r) => ["ADMIN", "SUPERVISOR"].includes(r))
  )
    requireThat(actor.id === assignedToId, "Task not found", "NOT_FOUND", 404);
}
export function authRouter(auth: AuthService) {
  const router = Router();
  const cfg = securityConfig();
  const admin = new AdminService(auth);
  const cookieName = cfg.secureCookies
    ? "__Secure-siamhub_refresh"
    : "siamhub_refresh";
  const cookieOptions = {
    httpOnly: true,
    secure: cfg.secureCookies,
    sameSite: "strict" as const,
    path: "/api/auth",
  };
  const cookie = (req: Request) => {
    const parts = (req.headers.cookie || "")
      .split(";")
      .map((v) => v.trim())
      .filter((v) => v.startsWith(cookieName + "="));
    return parts.length === 1 ? parts[0].slice(cookieName.length + 1) : "";
  };
  function channel(req: Request): Channel {
    if (req.get("X-SiamHub-Client") === "android" && !req.get("origin"))
      return "ANDROID";
    requireThat(
      req.get("X-SiamHub-Client") === "web" &&
        cfg.origins.includes(req.get("origin") || ""),
      "Request origin is not permitted",
      "CSRF",
      403,
    );
    return "WEB";
  }
  const sendSession = (
    res: Response,
    result: Awaited<ReturnType<AuthService["login"]>>,
    ch: Channel,
  ) => {
    const { refreshToken, ...safe } = result;
    if (ch === "WEB")
      res.cookie(cookieName, refreshToken, {
        ...cookieOptions,
        expires: result.sessionExpiresAt,
      });
    res.json(ch === "WEB" ? safe : result);
  };
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.use((req, _res, next) => {
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.get("origin") &&
      !cfg.origins.includes(req.get("origin")!)
    )
      return next(
        new DomainError("CSRF", "Request origin is not permitted", 403),
      );
    next();
  });
  const rate =
    (action: string, limit: number, seconds = 900) =>
    async (req: Request, _res: Response, next: NextFunction) => {
      try {
        await auth.rateLimit(`${action}-ip:${req.ip}`, limit, seconds);
        next();
      } catch (e) {
        next(e);
      }
    };
  router.post("/auth/login", rate("login", 50), async (req, res) => {
    const ch = channel(req);
    sendSession(res, await auth.login(req.body, ch), ch);
  });
  router.post("/auth/refresh", rate("refresh", 120, 60), async (req, res) => {
    const ch = channel(req);
    const raw =
      ch === "WEB"
        ? cookie(req)
        : parse(z.object({ refreshToken: z.string() }).strict(), req.body)
            .refreshToken;
    if (!raw) throw unauthorized();
    sendSession(res, await auth.refresh(raw, ch), ch);
  });
  router.post("/auth/logout", async (req, res) => {
    const ch = channel(req);
    await auth.logoutRefresh(
      ch === "WEB" ? cookie(req) : req.body?.refreshToken,
      ch,
    );
    if (bearer(req)) {
      try {
        await auth.logout(bearer(req));
      } catch (e) {
        if (!(e instanceof DomainError && e.status === 401)) throw e;
      }
    }
    res.clearCookie(cookieName, cookieOptions).json({ ok: true });
  });
  router.post("/auth/logout-all", authenticate(auth), async (req, res) => {
    channel(req);
    await auth.logout(bearer(req), true);
    res.clearCookie(cookieName, cookieOptions).json({ ok: true });
  });
  router.get("/auth/me", authenticate(auth), (_req, res) => {
    const {
      sessionId: _sid,
      channel: _ch,
      ...user
    } = res.locals.identity as Identity;
    res.json({ user });
  });
  router.post(
    "/auth/change-password",
    rate("password", 20),
    authenticate(auth),
    async (req, res) => {
      channel(req);
      await auth.changePassword(bearer(req), req.body);
      res.clearCookie(cookieName, cookieOptions).json({ ok: true });
    },
  );
  router.post(
    "/auth/forgot-password",
    rate("forgot", 10, 3600),
    async (req, res) => {
      channel(req);
      const { email } = parse(
        z.object({ email: z.string() }).strict(),
        req.body,
      );
      try {
        await auth.requestReset(email);
      } catch (e) {
        if (!(e instanceof DomainError && e.code === "RATE_LIMITED")) throw e;
      }
      res.json({
        message:
          "If this account is eligible and delivery is configured, reset instructions will be sent.",
      });
    },
  );
  router.post(
    "/auth/reset-password",
    rate("reset", 20, 3600),
    async (req, res) => {
      channel(req);
      await auth.resetPassword(req.body);
      res.clearCookie(cookieName, cookieOptions).json({ ok: true });
    },
  );
  router.use(
    ["/users", "/roles", "/permissions", "/owners", "/security-audit"],
    authenticate(auth),
  );
  const userId = (req: Request) => parse(id, Number(req.params.id));
  router.get("/users", async (req, res) =>
    res.json(await admin.listUsers(bearer(req), req.query)),
  );
  router.post("/users", async (req, res) =>
    res.status(201).json(await admin.createUser(bearer(req), req.body)),
  );
  router.get("/users/:id", async (req, res) =>
    res.json(await admin.getUser(bearer(req), userId(req))),
  );
  router.patch("/users/:id", async (req, res) =>
    res.json(await admin.updateUser(bearer(req), userId(req), req.body)),
  );
  router.patch("/users/:id/status", async (req, res) =>
    res.json(await admin.status(bearer(req), userId(req), req.body)),
  );
  router.put("/users/:id/roles", async (req, res) =>
    res.json(await admin.assignRoles(bearer(req), userId(req), req.body)),
  );
  router.get("/users/:id/owners", async (req, res) =>
    res.json(await admin.owners(bearer(req), userId(req))),
  );
  router.put("/users/:id/owners", async (req, res) =>
    res.json(await admin.owners(bearer(req), userId(req), req.body)),
  );
  router.post(
    "/users/:id/reset-password",
    rate("admin-reset", 20, 3600),
    async (req, res) => {
      const user = await admin.run(bearer(req), "users.update", async (tx) =>
        admin.manageableUser(tx, bearer(req), userId(req)),
      );
      const delivery = await auth.requestReset(user.email);
      const messages = {
        not_configured:
          "Email delivery is not configured. No secure link was sent.",
        failed:
          "The delivery service failed. No usable secure link was sent. Please try again later.",
        ineligible:
          "This account cannot receive a password link while inactive. Restore it first.",
        accepted:
          "The secure link was accepted by the configured delivery service. This does not confirm email delivery.",
      };
      res.json({ delivery, message: messages[delivery] });
    },
  );
  router.get("/roles", async (req, res) =>
    res.json(await admin.roles(bearer(req))),
  );
  router.get("/roles/:id", async (req, res) =>
    res.json((await admin.roles(bearer(req), userId(req)))[0]),
  );
  router.post("/roles", async (req, res) =>
    res.status(201).json(await admin.editRole(bearer(req), req.body)),
  );
  router.patch("/roles/:id", async (req, res) =>
    res.json(await admin.editRole(bearer(req), req.body, userId(req))),
  );
  router.put("/roles/:id/permissions", async (req, res) =>
    res.json(await admin.rolePermissions(bearer(req), userId(req), req.body)),
  );
  router.get("/permissions", async (req, res) =>
    res.json(await admin.permissions(bearer(req))),
  );
  router.get("/owners", async (req, res) =>
    res.json(await admin.ownerOptions(bearer(req))),
  );
  router.get("/security-audit", async (req, res) =>
    res.json(await admin.audit(bearer(req), req.query)),
  );
  const auditDenied: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof DomainError && error.status === 403) {
      void securityAudit(
        auth.db,
        (res.locals.identity as Identity | undefined)?.id ?? null,
        "AUTHORIZATION_DENIED",
        0,
        { code: error.code },
      ).then(
        () => next(error),
        () => next(error),
      );
    } else next(error);
  };
  router.use(auditDenied);
  return router;
}
export const securityErrors: ErrorRequestHandler = (
  error,
  _req,
  res,
  _next,
) => {
  let status = 500,
    code = "INTERNAL",
    message = "The request could not be completed.";
  if (error instanceof DomainError) {
    status = error.status;
    code = error.code;
    message = error.message;
  } else if (error instanceof z.ZodError) {
    status = 422;
    code = "VALIDATION";
    message = "Invalid request fields.";
  } else if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      status = 409;
      code = "DUPLICATE";
      message = "A record with this unique value already exists.";
    }
    if (error.code === "P2025") {
      status = 404;
      code = "NOT_FOUND";
      message = "Record not found.";
    }
    if (error.code === "P2003") {
      status = 422;
      code = "VALIDATION";
      message = "Referenced record is invalid.";
    }
  } else if (error?.type === "entity.too.large") {
    status = 413;
    code = "BODY_TOO_LARGE";
    message = "Request body is too large.";
  } else if (error instanceof SyntaxError) {
    status = 400;
    code = "INVALID_JSON";
    message = "Invalid JSON request.";
  }
  if (status === 429) res.setHeader("Retry-After", "900");
  res.status(status).json({ error: { code, message } });
};
