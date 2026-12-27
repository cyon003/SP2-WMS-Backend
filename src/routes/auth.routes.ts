import { Router } from "express";
import { changePasswordController, loginController, logoutAllController, logoutController, meController, refreshController } from "../controllers/auth.controller.js";
import { authenticate } from "../middleware/authenticate.js";

export const authRouter = Router();
authRouter.post("/login", loginController);
authRouter.post("/refresh", refreshController);
authRouter.get("/me", authenticate, meController);
authRouter.post("/logout", logoutController);
authRouter.post("/logout-all", authenticate, logoutAllController);
authRouter.post("/change-password", authenticate, changePasswordController);
