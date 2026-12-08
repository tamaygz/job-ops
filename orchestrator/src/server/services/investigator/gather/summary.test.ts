import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@server/repositories/investigatorSourceRepository", () => ({
  findByDossier: vi.fn(),
}));

vi.mock("@server/repositories/investigatorSummaryRepository", () => ({
  findLatest: vi.fn(),
  create: vi.fn(),
}));

import * as sourceRepo from "@server/repositories/investigatorSourceRepository";
import * as summaryRepo from "@server/repositories/investigatorSummaryRepository";
import type { InvestigatorSource } from "@shared/types";
import { runSummaryPhase } from "./summary";
import type { InvestigatorGatherContext } from "./types";

describe("runSummaryPhase", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("skips summaries until a source is reviewed", async () => {
    vi.mocked(sourceRepo.findByDossier).mockResolvedValue([
      { reviewState: "unreviewed" },
    ] as InvestigatorSource[]);
    const reportProgress = vi.fn();

    const result = await runSummaryPhase({
      runId: "run-1",
      dossierId: "dossier-1",
      runKind: "company_brief",
      researchQuestion: null,
      reportProgress,
    } as unknown as InvestigatorGatherContext);

    expect(result.createdCount).toBe(0);
    expect(summaryRepo.create).not.toHaveBeenCalled();
    expect(reportProgress).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "summary",
        message: "Summary waits for source review",
      }),
    );
  });
});
