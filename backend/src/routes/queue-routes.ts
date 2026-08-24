import { Router } from "express";
import { jobController } from "../controllers/job-controller.js";
import { queueController } from "../controllers/queue-controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { validateBody, validateQuery } from "../middleware/validate.js";
import { asyncHandler } from "../utils/async-handler.js";
import { createJobBodySchema } from "../validation/job-schemas.js";
import {
  createQueueBodySchema,
  queueListQuerySchema,
  updateQueueBodySchema,
} from "../validation/queue-schemas.js";

export const queueRouter = Router();

queueRouter.use(authenticate);

queueRouter.post("/", validateBody(createQueueBodySchema), asyncHandler(queueController.create));

queueRouter.get("/", validateQuery(queueListQuerySchema), asyncHandler(queueController.list));

queueRouter.get("/:id", asyncHandler(queueController.getById));

queueRouter.patch("/:id", validateBody(updateQueueBodySchema), asyncHandler(queueController.update));

queueRouter.post("/:id/pause", asyncHandler(queueController.pause));

queueRouter.post("/:id/resume", asyncHandler(queueController.resume));

queueRouter.post(
  "/:id/jobs",
  validateBody(createJobBodySchema),
  asyncHandler(jobController.create),
);
