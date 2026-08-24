import { z } from "zod";
import { paginationQuerySchema, uuidSchema } from "./common-schemas.js";

export const deadLetterListQuerySchema = paginationQuerySchema.extend({
  queueId: uuidSchema.optional(),
  status: z.enum(["OPEN", "REPLAYED", "DISCARDED"]).optional(),
});
