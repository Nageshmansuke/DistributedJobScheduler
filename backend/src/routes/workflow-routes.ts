import { Router } from "express";
import { dependencyController } from "../controllers/dependency-controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { asyncHandler } from "../utils/async-handler.js";

export const workflowRouter = Router();

workflowRouter.use(authenticate);
workflowRouter.get("/:jobId", asyncHandler(dependencyController.workflow));
