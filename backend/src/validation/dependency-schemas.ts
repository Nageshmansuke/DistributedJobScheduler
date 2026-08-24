import { z } from "zod";
import { uuidSchema } from "./common-schemas.js";

export const createDependencyBodySchema = z.object({
  dependsOnJobId: uuidSchema,
  failurePolicy: z.enum(["BLOCK", "SKIP", "CONTINUE"]).default("BLOCK"),
});

export type CreateDependencyBody = z.infer<typeof createDependencyBodySchema>;
