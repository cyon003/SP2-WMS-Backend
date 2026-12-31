import { adjustmentRouter } from "./adjustments/http.js";
import { damageReturnRouter } from "./damage-return/http.js";
import { fulfillmentRouter } from "./fulfillment/http.js";
import { orderRouter } from "./orders/http.js";
import { inventoryRouter } from "./stage3/inventory-http.js";
import { receivingRouter as stage3ReceivingRouter } from "./stage3/http.js";
import { receivingRouter as inboundReceivingRouter } from "./routes/receiving.routes.js";
import { notificationRouter } from "./routes/notification.routes.js";
import { masterDataRouter } from "./master-data/http.js";
import { AuthService } from "./auth/service.js";
import { authRouter, securityErrors } from "./auth/http.js";
import { securityConfig } from "./auth/security.js";
import { errorHandler } from "./middleware/error-handler.js";
import { developmentResetDelivery } from "./auth/delivery.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { prisma } from "./lib/prisma.js";
import { checkAIHealth } from "./services/ai.service.js";
export interface HealthDependencies {
  checkDatabase: () => Promise<unknown>;
  checkAI: () => Promise<unknown>;
}

export function createApp(
  dependencies: HealthDependencies = {
    checkDatabase: () => prisma.$queryRaw`SELECT 1`,
    checkAI: checkAIHealth,
  },
  auth: AuthService = new AuthService(prisma, developmentResetDelivery()),
) {
  const app = express();
  const config = securityConfig();
  app.disable("x-powered-by");

  // Security middleware
  app.use(helmet());

  // CORS configuration
  app.use(
    cors({
      origin: (origin, callback) => callback(null, !origin || config.origins.includes(origin)),
      credentials: true,
    }),
  );

  // JSON body parser
  app.use(express.json({ limit: "16kb" }));
  app.use("/api", authRouter(auth));
  app.use("/api", masterDataRouter(auth));
  app.use("/api", stage3ReceivingRouter(auth));
  app.use("/api/receiving", inboundReceivingRouter(auth), errorHandler);
  app.use("/api/notifications", notificationRouter(auth), errorHandler);
  app.use("/api", fulfillmentRouter(auth));
  app.use("/api/orders", orderRouter(auth));
  app.use("/api/inventory/adjustments", adjustmentRouter(auth));
  app.use("/api/inventory", inventoryRouter(auth));

  // Backend health check
  app.get("/api/health", (_req, res) => {
    res.json({
      status: "success",
      message: "SiamHub WMS Backend is running",
    });
  });

  // PostgreSQL health check
  app.get("/api/db-health", async (_req, res) => {
    try {
      await dependencies.checkDatabase();

      res.json({
        status: "success",
        message: "PostgreSQL connected through Prisma",
      });
    } catch (error) {
      console.error("Database error:", error);

      res.status(503).json({
        status: "error",
        message: "Database connection failed",
      });
    }
  });

  app.get("/api/ai-health", async (_req, res) => {
    try {
      const result = await dependencies.checkAI();

      res.json({
        status: "success",
        service: "AI",
        data: result,
      });
    } catch (error) {
      console.error("AI service error:", error);

      res.status(503).json({
        status: "error",
        message: "AI service unavailable",
      });
    }
  });

  // Keep main's damage/return endpoints mounted alongside the catalog routes above.
  app.use("/api", damageReturnRouter(auth));
  app.use(securityErrors);
  return app;
}

export default createApp();
