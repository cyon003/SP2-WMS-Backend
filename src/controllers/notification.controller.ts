import type { Request, Response } from "express";
import { notificationIdParamSchema, notificationListSchema } from "../validation/receiving.schemas.js";
import { getUserNotification, listUserNotifications, markAllUserNotificationsRead, markUserNotificationRead } from "../services/receiving-query.service.js";

export async function listNotificationsController(req: Request, res: Response) {
  const filters = notificationListSchema.parse(req.query);
  return res.json(await listUserNotifications(req.auth!.userId, { ...filters, unreadOnly: filters.unreadOnly === "true" }));
}

export async function getNotificationController(req: Request, res: Response) {
  const { notificationId } = notificationIdParamSchema.parse(req.params);
  return res.json(await getUserNotification(req.auth!.userId, notificationId));
}

export async function markNotificationReadController(req: Request, res: Response) {
  const { notificationId } = notificationIdParamSchema.parse(req.params);
  return res.json(await markUserNotificationRead(req.auth!.userId, notificationId));
}

export async function markAllNotificationsReadController(req: Request, res: Response) {
  return res.json(await markAllUserNotificationsRead(req.auth!.userId));
}
