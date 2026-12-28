import { empty, pathId, requestKey } from "../stage3/http-input.js";
import { Router } from "express";
import { authenticate, bearer, requirePermission } from "../auth/http.js";
import type { AuthService } from "../auth/service.js";
import { authorizedStage3 } from "../auth/stage3.js";
import { parse } from "../stage3/validation.js";

export function adjustmentRouter(auth: AuthService) {
  const router = Router();
  router.use(authenticate(auth));
  router.get("/", requirePermission("adjustments.read"), async (req, res) => {
    const { actor, adjustments } = await authorizedStage3(auth, bearer(req));
    res.json(await adjustments.read(actor, req.query));
  });
  router.get("/:id", requirePermission("adjustments.read"), async (req, res) => {
    parse(empty, req.query);
    const { actor, adjustments } = await authorizedStage3(auth, bearer(req));
    res.json(await adjustments.read(actor, {}, pathId(req.params.id)));
  });
  router.post("/", requirePermission("adjustments.request"), async (req, res) => {
    parse(empty, req.query);
    const { actor, adjustments } = await authorizedStage3(auth, bearer(req));
    res.status(201).json(await adjustments.request(actor, requestKey(req), req.body));
  });
  router.patch("/:id", requirePermission("adjustments.request"), async (req, res) => {
    parse(empty, req.query);
    const { actor, adjustments } = await authorizedStage3(auth, bearer(req));
    res.json(await adjustments.edit(actor, requestKey(req), pathId(req.params.id), req.body));
  });
  for (const action of ["approve", "reject", "cancel"] as const) {
    const permission = action === "cancel" ? "adjustments.request" : "adjustments." + action;
    router.post("/:id/" + action, requirePermission(permission), async (req, res) => {
      parse(empty, req.query);
      const { actor, adjustments } = await authorizedStage3(auth, bearer(req));
      res.json(await adjustments.decide(actor, requestKey(req),
        pathId(req.params.id), action, req.body));
    });
  }
  return router;
}
