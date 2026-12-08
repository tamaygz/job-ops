import * as summaryService from "@server/services/investigator/summaryService";
import type { RunKind, SummaryType } from "@shared/types";
import type { InvestigatorGatherContext } from "./types";

const SUMMARY_TYPES_BY_RUN_KIND: Record<RunKind, SummaryType[]> = {
  company_brief: ["company_brief", "interview_angles"],
  people_scan: ["people_brief"],
  dossier_refresh: ["company_brief", "people_brief", "interview_angles"],
};

export async function runSummaryPhase(
  context: InvestigatorGatherContext,
): Promise<{ createdCount: number; failures: string[] }> {
  const summaryTypes = SUMMARY_TYPES_BY_RUN_KIND[context.runKind] ?? [];
  let createdCount = 0;
  const failures: string[] = [];

  if (!(await summaryService.hasReviewedSources(context.dossierId))) {
    context.reportProgress({
      runId: context.runId,
      dossierId: context.dossierId,
      status: "running",
      phase: "summary",
      message: "Summary waits for source review",
    });
    return { createdCount, failures };
  }

  for (const summaryType of summaryTypes) {
    const label = summaryType.replace(/_/g, " ");
    try {
      await summaryService.regenerateSummary(
        context.dossierId,
        summaryType,
        context.runId,
        context.researchQuestion,
      );
    } catch {
      // summaryService logs the cause
      failures.push(summaryType);
      context.reportProgress({
        runId: context.runId,
        dossierId: context.dossierId,
        status: "running",
        phase: "summary",
        message: `Failed to generate ${label}`,
      });
      continue;
    }
    createdCount += 1;

    context.reportProgress({
      runId: context.runId,
      dossierId: context.dossierId,
      status: "running",
      phase: "summary",
      message: `Generated ${label}`,
    });
  }

  return { createdCount, failures };
}
