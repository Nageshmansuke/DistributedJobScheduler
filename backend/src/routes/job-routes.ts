import { Router } from "express";
import { dependencyController } from "../controllers/dependency-controller.js";
import { failureAnalysisController } from "../controllers/failure-analysis-controller.js";
import { jobController } from "../controllers/job-controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { validateBody, validateQuery } from "../middleware/validate.js";
import { asyncHandler } from "../utils/async-handler.js";
import { createDependencyBodySchema } from "../validation/dependency-schemas.js";
import { jobListQuerySchema } from "../validation/job-schemas.js";

export const jobRouter = Router();

jobRouter.use(authenticate);

jobRouter.get("/", validateQuery(jobListQuerySchema), asyncHandler(jobController.list));

jobRouter.get("/:id/dependencies", asyncHandler(dependencyController.list));
jobRouter.post(
  "/:id/dependencies",
  validateBody(createDependencyBodySchema),
  asyncHandler(dependencyController.create),
);
jobRouter.delete("/:id/dependencies/:dependencyId", asyncHandler(dependencyController.remove));

jobRouter.get("/:id/failure-analysis", asyncHandler(failureAnalysisController.get));
jobRouter.post("/:id/failure-analysis", asyncHandler(failureAnalysisController.create));

jobRouter.get("/:id", asyncHandler(jobController.getById));

jobRouter.post("/:id/cancel", asyncHandler(jobController.cancel));
