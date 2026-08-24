import rateLimit from "express-rate-limit";
import { env } from "../config/env.js";

const skipInTest = (): boolean => env.NODE_ENV === "test";

export const authRateLimit = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: skipInTest,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: "RATE_LIMITED",
        message: "Too many authentication attempts. Try again later.",
        details: {},
      },
      requestId: req.requestId,
    });
  },
});
