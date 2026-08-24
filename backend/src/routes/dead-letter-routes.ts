import { Router } from "express";
import { deadLetterController } from "../controllers/dead-letter-controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { validateQuery } from "../middleware/validate.js";
import { asyncHandler } from "../utils/async-handler.js";
import { deadLetterListQuerySchema } from "../validation/dead-letter-schemas.js";

export const deadLetterRouter = Router();

deadLetterRouter.use(authenticate);

deadLetterRouter.get(
  "/",
  validateQuery(deadLetterListQuerySchema),
  asyncHandler(deadLetterController.list),
);

deadLetterRouter.get("/:id", asyncHandler(deadLetterController.getById));

deadLetterRouter.post("/:id/replay", asyncHandler(deadLetterController.replay));

deadLetterRouter.post("/:id/discard", asyncHandler(deadLetterController.discard));
