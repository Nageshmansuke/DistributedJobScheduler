import { Router } from "express";
import { jobController } from "../controllers/job-controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { asyncHandler } from "../utils/async-handler.js";

export const batchRouter = Router();

batchRouter.use(authenticate);
batchRouter.get("/:id", asyncHandler(jobController.getBatch));
