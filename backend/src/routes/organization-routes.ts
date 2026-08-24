import { Router } from "express";
import { organizationController } from "../controllers/organization-controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { validateBody, validateQuery } from "../middleware/validate.js";
import { asyncHandler } from "../utils/async-handler.js";
import {
  addMemberBodySchema,
  createOrganizationBodySchema,
  organizationListQuerySchema,
} from "../validation/organization-schemas.js";

export const organizationRouter = Router();

organizationRouter.use(authenticate);

organizationRouter.post(
  "/",
  validateBody(createOrganizationBodySchema),
  asyncHandler(organizationController.create),
);

organizationRouter.get(
  "/",
  validateQuery(organizationListQuerySchema),
  asyncHandler(organizationController.list),
);

organizationRouter.get("/:id", asyncHandler(organizationController.getById));

organizationRouter.get("/:id/members", asyncHandler(organizationController.listMembers));

organizationRouter.post(
  "/:id/members",
  validateBody(addMemberBodySchema),
  asyncHandler(organizationController.addMember),
);
