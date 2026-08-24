-- Bonus features: job dependencies, lease tokens, AI failure analysis.
-- Additive. Existing job rows are unchanged.

ALTER TYPE "JobStatus" ADD VALUE 'SKIPPED';
ALTER TYPE "FailureCategory" ADD VALUE 'AUTHENTICATION_ERROR';
ALTER TYPE "FailureCategory" ADD VALUE 'AUTHORIZATION_ERROR';
ALTER TYPE "FailureCategory" ADD VALUE 'RESOURCE_ERROR';

CREATE TYPE "DependencyFailurePolicy" AS ENUM ('BLOCK', 'SKIP', 'CONTINUE');
CREATE TYPE "AnalysisStatus" AS ENUM ('READY', 'FAILED', 'UNAVAILABLE');

ALTER TABLE "jobs" ADD COLUMN "lease_token" UUID;

CREATE TABLE "job_dependencies" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "depends_on_job_id" UUID NOT NULL,
    "failure_policy" "DependencyFailurePolicy" NOT NULL DEFAULT 'BLOCK',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_dependencies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "job_dependencies_no_self" CHECK ("job_id" <> "depends_on_job_id")
);

CREATE UNIQUE INDEX "job_dependencies_job_id_depends_on_job_id_key" ON "job_dependencies"("job_id", "depends_on_job_id");
CREATE INDEX "job_dependencies_depends_on_job_id_idx" ON "job_dependencies"("depends_on_job_id");

ALTER TABLE "job_dependencies" ADD CONSTRAINT "job_dependencies_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "job_dependencies" ADD CONSTRAINT "job_dependencies_depends_on_job_id_fkey" FOREIGN KEY ("depends_on_job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "failure_analyses" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "execution_id" UUID,
    "status" "AnalysisStatus" NOT NULL DEFAULT 'READY',
    "category" "FailureCategory",
    "summary" TEXT,
    "probable_cause" TEXT,
    "recommendation" TEXT,
    "confidence" DOUBLE PRECISION,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "failure_analyses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "failure_analyses_confidence_range" CHECK ("confidence" IS NULL OR ("confidence" >= 0 AND "confidence" <= 1))
);

CREATE INDEX "failure_analyses_job_id_created_at_idx" ON "failure_analyses"("job_id", "created_at");
CREATE INDEX "failure_analyses_execution_id_idx" ON "failure_analyses"("execution_id");

ALTER TABLE "failure_analyses" ADD CONSTRAINT "failure_analyses_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "failure_analyses" ADD CONSTRAINT "failure_analyses_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "job_executions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
