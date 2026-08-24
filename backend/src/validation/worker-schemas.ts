import { z } from "zod";
import { paginationQuerySchema, uuidSchema } from "./common-schemas.js";

export const workerListQuerySchema = paginationQuerySchema.extend({
  projectId: uuidSchema.optional(),
  status: z.enum(["STARTING", "ACTIVE", "BUSY", "DRAINING", "OFFLINE", "FAILED"]).optional(),
  health: z.enum(["HEALTHY", "DEGRADED", "UNHEALTHY"]).optional(),
});
