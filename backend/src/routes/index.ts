import { Router } from "express";
import { authRouter } from "./auth-routes.js";
import { organizationRouter } from "./organization-routes.js";
import { projectRouter } from "./project-routes.js";
import { batchRouter } from "./batch-routes.js";
import { jobRouter } from "./job-routes.js";
import { queueRouter } from "./queue-routes.js";
import { scheduledJobRouter } from "./scheduled-job-routes.js";
import { workerRouter } from "./worker-routes.js";
import { deadLetterRouter } from "./dead-letter-routes.js";
import { workflowRouter } from "./workflow-routes.js";

export const apiRouter = Router();

apiRouter.use("/auth", authRouter);
apiRouter.use("/organizations", organizationRouter);
apiRouter.use("/projects", projectRouter);
apiRouter.use("/queues", queueRouter);
apiRouter.use("/jobs", jobRouter);
apiRouter.use("/batches", batchRouter);
apiRouter.use("/scheduled-jobs", scheduledJobRouter);
apiRouter.use("/workers", workerRouter);
apiRouter.use("/dead-letter-jobs", deadLetterRouter);
apiRouter.use("/workflows", workflowRouter);
