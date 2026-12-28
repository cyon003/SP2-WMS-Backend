import { Router } from "express";
import type { AuthService } from "../auth/service.js";
import { getNotificationController, listNotificationsController, markAllNotificationsReadController, markNotificationReadController } from "../controllers/notification.controller.js";
import { authenticate } from "../middleware/authenticate.js";

export function notificationRouter(auth: AuthService) {
  const router = Router();
  router.use(authenticate(auth));
  router.get("/", listNotificationsController);
  router.patch("/read-all", markAllNotificationsReadController);
  router.get("/:notificationId", getNotificationController);
  router.patch("/:notificationId/read", markNotificationReadController);
  return router;
}
