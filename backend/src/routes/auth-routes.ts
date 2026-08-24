import { Router } from "express";
import { authController } from "../controllers/auth-controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { authRateLimit } from "../middleware/rate-limit.js";
import { validateBody } from "../middleware/validate.js";
import { asyncHandler } from "../utils/async-handler.js";
import { loginBodySchema, registerBodySchema } from "../validation/auth-schemas.js";

export const authRouter = Router();

authRouter.post(
  "/register",
  authRateLimit,
  validateBody(registerBodySchema),
  asyncHandler(authController.register),
);

authRouter.post(
  "/login",
  authRateLimit,
  validateBody(loginBodySchema),
  asyncHandler(authController.login),
);

authRouter.get("/me", authenticate, asyncHandler(authController.me));
