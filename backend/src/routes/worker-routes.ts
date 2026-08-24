import { Router } from "express";
import { workerController } from "../controllers/worker-controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { validateQuery } from "../middleware/validate.js";
import { asyncHandler } from "../utils/async-handler.js";
import { workerListQuerySchema } from "../validation/worker-schemas.js";

export const workerRouter = Router();

workerRouter.use(authenticate);
workerRouter.get("/", validateQuery(workerListQuerySchema), asyncHandler(workerController.list));
workerRouter.get("/:id", asyncHandler(workerController.getById));
