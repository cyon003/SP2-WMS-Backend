import { prisma } from "../lib/prisma.js";
import { createNotificationSchema } from "../validation/receiving.schemas.js";

export async function createNotificationWithRecipients(input: unknown) {
  const data = createNotificationSchema.parse(input);

  return prisma.$transaction((tx) => tx.notification.create({
    data: {
      title: data.title,
      message: data.message,
      notificationType: data.notificationType,
      ...data.source,
      recipients: {
        create: data.recipientUserIds.map((userId) => ({ userId, isRead: false }))
      }
    },
    include: { recipients: true }
  }));
}
