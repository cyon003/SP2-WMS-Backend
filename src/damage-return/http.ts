import { Router } from "express";
import { authenticate, bearer, requirePermission } from "../auth/http.js";
import type { AuthService } from "../auth/service.js";
import { authorizedStage3 } from "../auth/stage3.js";
import { empty, pathId, requestKey } from "../stage3/http-input.js";
import { parse } from "../stage3/validation.js";

export function damageReturnRouter(auth: AuthService) {
  const router = Router();
  const session = authenticate(auth);

  router.get("/damage-reports", session, requirePermission("damages.read"), async (req, res) => {
    const { actor, damageReturns } = await authorizedStage3(auth, bearer(req));
    res.json(await damageReturns.listDamage(actor, req.query));
  });
  router.post("/damage-reports", session, requirePermission("damages.request"), async (req, res) => {
    parse(empty, req.query);
    const { actor, damageReturns } = await authorizedStage3(auth, bearer(req));
    res.status(201).json(await damageReturns.createDamage(actor, requestKey(req), req.body));
  });
  router.post("/damage-reports/:id/confirm", session, requirePermission("damages.approve"), async (req, res) => {
    const { actor, damageReturns } = await authorizedStage3(auth, bearer(req));
    res.json(await damageReturns.confirmDamage(actor, requestKey(req), pathId(req.params.id), req.body));
  });
  router.post("/damage-reports/:id/reject", session, requirePermission("damages.reject"), async (req, res) => {
    const { actor, damageReturns } = await authorizedStage3(auth, bearer(req));
    res.json(await damageReturns.rejectDamage(actor, requestKey(req), pathId(req.params.id), req.body));
  });
  router.post("/damage-reports/:id/cancel", session, requirePermission("damages.request"), async (req, res) => {
    const { actor, damageReturns } = await authorizedStage3(auth, bearer(req));
    res.json(await damageReturns.cancelDamage(actor, requestKey(req), pathId(req.params.id), req.body));
  });

  router.get("/returns", session, requirePermission("returns.read"), async (req, res) => {
    const { actor, damageReturns } = await authorizedStage3(auth, bearer(req));
    res.json(await damageReturns.listReturns(actor, req.query));
  });
  router.post("/returns", session, requirePermission("returns.request"), async (req, res) => {
    parse(empty, req.query);
    const { actor, damageReturns } = await authorizedStage3(auth, bearer(req));
    res.status(201).json(await damageReturns.createReturn(actor, requestKey(req), req.body));
  });
  for (const action of ["approve", "reject", "cancel"] as const) {
    router.post(`/returns/:id/${action}`, session, requirePermission(
      action === "cancel" ? "returns.request" : `returns.${action}`,
    ), async (req, res) => {
      const { actor, damageReturns } = await authorizedStage3(auth, bearer(req));
      res.json(await damageReturns.decideReturn(actor, requestKey(req), pathId(req.params.id), action, req.body));
    });
  }
  router.post("/returns/:id/receive", session, requirePermission("returns.receive"), async (req, res) => {
    const { actor, damageReturns } = await authorizedStage3(auth, bearer(req));
    res.json(await damageReturns.receiveReturn(actor, requestKey(req), pathId(req.params.id), req.body));
  });

  return router;
}
