import { badRequest, notFound, toAppError } from "@infra/errors";
import { fail, ok } from "@infra/http";
import { logger } from "@infra/logger";
import { isDemoMode, sendDemoBlocked } from "@server/config/demo";
import * as jobsRepo from "@server/repositories/jobs";
import type { JobStatus } from "@shared/types";
import { type Request, type Response, Router } from "express";
import { z } from "zod";
import { removeDeletedJobFiles } from "./mutations";

export const jobsMaintenanceRouter = Router();

const jobStatusParamSchema = z.enum([
  "discovered",
  "processing",
  "ready",
  "applied",
  "in_progress",
  "skipped",
  "expired",
]);

jobsMaintenanceRouter.delete(
  "/status/:status",
  async (req: Request, res: Response) => {
    try {
      if (isDemoMode()) {
        return sendDemoBlocked(
          res,
          "Clearing jobs by status is disabled to keep the demo stable.",
          {
            route: "DELETE /api/jobs/status/:status",
            status: req.params.status,
          },
        );
      }

      const parseResult = jobStatusParamSchema.safeParse(req.params.status);
      if (!parseResult.success) {
        return fail(res, badRequest("Invalid job status"));
      }

      const status: JobStatus = parseResult.data;
      const count = await jobsRepo.deleteJobsByStatus(status);

      ok(res, {
        message: `Cleared ${count} ${status} jobs`,
        count,
      });
    } catch (error) {
      fail(res, toAppError(error));
    }
  },
);

jobsMaintenanceRouter.delete(
  "/score/:threshold",
  async (req: Request, res: Response) => {
    try {
      if (isDemoMode()) {
        return sendDemoBlocked(
          res,
          "Clearing jobs by score is disabled to keep the demo stable.",
          {
            route: "DELETE /api/jobs/score/:threshold",
            threshold: req.params.threshold,
          },
        );
      }

      const threshold = Number(req.params.threshold);
      if (!Number.isInteger(threshold) || threshold < 0 || threshold > 100) {
        return fail(
          res,
          badRequest("Threshold must be a number between 0 and 100"),
        );
      }

      const count = await jobsRepo.deleteJobsBelowScore(threshold);

      ok(res, {
        message: `Cleared ${count} jobs with score below ${threshold}`,
        count,
        threshold,
      });
    } catch (error) {
      fail(res, toAppError(error));
    }
  },
);

const mergeDuplicatesSchema = z
  .object({
    keepId: z.string().min(1),
    duplicateIds: z.array(z.string().min(1)).min(1).max(50),
  })
  .refine((body) => !body.duplicateIds.includes(body.keepId), {
    message: "keepId cannot also be a duplicate",
  });

// Human-confirmed merge: notes move to the kept job, the duplicates are deleted.
jobsMaintenanceRouter.post(
  "/duplicates/merge",
  async (req: Request, res: Response) => {
    const route = "POST /api/jobs/duplicates/merge";
    try {
      if (isDemoMode()) {
        return sendDemoBlocked(
          res,
          "Merging jobs is disabled to keep the demo stable.",
          { route },
        );
      }

      const parseResult = mergeDuplicatesSchema.safeParse(req.body);
      if (!parseResult.success) {
        return fail(res, badRequest("Invalid merge request"));
      }
      const { keepId, duplicateIds } = parseResult.data;
      if (!(await jobsRepo.getJobById(keepId))) {
        return fail(res, notFound("Job to keep not found"));
      }

      const movedNotes = await jobsRepo.moveJobNotes(duplicateIds, keepId);
      const deleted: string[] = [];
      const skipped: string[] = [];
      for (const jobId of duplicateIds) {
        if ((await jobsRepo.deleteJob(jobId)) === "deleted") {
          deleted.push(jobId);
          await removeDeletedJobFiles(jobId, route);
        } else {
          skipped.push(jobId);
        }
      }

      logger.info("Duplicate jobs merged", {
        route,
        jobId: keepId,
        deletedCount: deleted.length,
        skippedCount: skipped.length,
        movedNotes,
      });
      ok(res, { keptJobId: keepId, deleted, skipped, movedNotes });
    } catch (error) {
      fail(res, toAppError(error));
    }
  },
);
