import { Router } from "express";
import { getNotificationController, listNotificationsController, markAllNotificationsReadController, markNotificationReadController } from "../controllers/notification.controller.js";
import { authenticate } from "../middleware/authenticate.js";

export const notificationRouter = Router();
notificationRouter.use(authenticate);
notificationRouter.get("/", listNotificationsController);
notificationRouter.patch("/read-all", markAllNotificationsReadController);
notificationRouter.get("/:notificationId", getNotificationController);
notificationRouter.patch("/:notificationId/read", markNotificationReadController);
