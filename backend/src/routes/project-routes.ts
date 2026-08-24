import { Router } from "express";
import { metricsController } from "../controllers/metrics-controller.js";
import { projectController } from "../controllers/project-controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { validateBody, validateQuery } from "../middleware/validate.js";
import { asyncHandler } from "../utils/async-handler.js";
import { createProjectBodySchema, projectListQuerySchema } from "../validation/project-schemas.js";

export const projectRouter = Router();

projectRouter.use(authenticate);

projectRouter.post("/", validateBody(createProjectBodySchema), asyncHandler(projectController.create));

projectRouter.get("/", validateQuery(projectListQuerySchema), asyncHandler(projectController.list));

projectRouter.get("/:id/metrics", asyncHandler(metricsController.project));

projectRouter.get("/:id", asyncHandler(projectController.getById));
