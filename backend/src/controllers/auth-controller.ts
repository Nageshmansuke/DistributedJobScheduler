import type { Request, Response } from "express";
import { authService } from "../services/auth-service.js";
import { sendSuccess } from "../utils/http.js";
import type { LoginBody, RegisterBody } from "../validation/auth-schemas.js";

export const authController = {
  async register(req: Request, res: Response): Promise<void> {
    const result = await authService.register(req.body as RegisterBody);
    sendSuccess(res, 201, result);
  },

  async login(req: Request, res: Response): Promise<void> {
    const result = await authService.login(req.body as LoginBody);
    sendSuccess(res, 200, result);
  },

  async me(req: Request, res: Response): Promise<void> {
    const user = await authService.getMe(req.user!.id);
    sendSuccess(res, 200, { user });
  },
};
