import { Router } from "express";
import { jobController } from "../controllers/job-controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { asyncHandler } from "../utils/async-handler.js";

export const scheduledJobRouter = Router();

scheduledJobRouter.use(authenticate);
scheduledJobRouter.get("/:id", asyncHandler(jobController.getScheduledJob));
