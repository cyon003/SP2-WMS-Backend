import { z } from "zod";

export const loginSchema = z.object({
  email: z.email().max(255),
  password: z.string().min(1).max(1024),
  remember: z.boolean().default(false),
}).strict();

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(12).max(128),
}).strict().refine((value) => value.currentPassword !== value.newPassword, { path: ["newPassword"], message: "New password must differ from current password." });
