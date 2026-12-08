import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@server/repositories/investigatorSourceRepository", () => ({
  findByDossier: vi.fn(),
}));

vi.mock("@server/repositories/investigatorPeopleRepository", () => ({
  findByDossier: vi.fn().mockResolvedValue([]),
}));

vi.mock("@server/repositories/investigatorSummaryRepository", () => ({
  create: vi.fn(),
}));

vi.mock("@server/repositories/investigatorDossierRepository", () => ({
  findById: vi
    .fn()
    .mockResolvedValue({ companyName: "Acme", companyUrl: null }),
}));

vi.mock("@server/repositories/settings", () => ({
  getSetting: vi.fn().mockResolvedValue(null),
}));

vi.mock("@server/services/modelSelection", () => ({
  resolveLlmModel: vi.fn().mockResolvedValue("test-model"),
  createConfiguredLlmService: vi.fn().mockResolvedValue({
    callJson: vi.fn().mockResolvedValue({ success: false, error: "down" }),
  }),
}));

import * as sourceRepo from "@server/repositories/investigatorSourceRepository";
import * as summaryRepo from "@server/repositories/investigatorSummaryRepository";
import type { InvestigatorSource } from "@shared/types";
import { runSummaryPhase } from "./summary";
import type { InvestigatorGatherContext } from "./types";

function makeContext(reportProgress = vi.fn()) {
  return {
    runId: "run-1",
    dossierId: "dossier-1",
    runKind: "company_brief",
    researchQuestion: null,
    reportProgress,
  } as unknown as InvestigatorGatherContext;
}

describe("runSummaryPhase", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports failed summaries without saving a placeholder", async () => {
    vi.mocked(sourceRepo.findByDossier).mockResolvedValue([
      { title: "S", capturedExcerpt: "x", reviewState: "verified" },
    ] as InvestigatorSource[]);

    const result = await runSummaryPhase(makeContext());

    expect(result).toEqual({
      createdCount: 0,
      failures: ["company_brief", "interview_angles"],
    });
    expect(summaryRepo.create).not.toHaveBeenCalled();
  });

  it("skips summaries while only unreviewed third-party sources exist", async () => {
    vi.mocked(sourceRepo.findByDossier).mockResolvedValue([
      {
        reviewState: "unreviewed",
        sourceType: "other_web_page",
        sourceHost: "example.com",
      },
    ] as InvestigatorSource[]);
    const reportProgress = vi.fn();

    const result = await runSummaryPhase(makeContext(reportProgress));

    expect(result.createdCount).toBe(0);
    expect(summaryRepo.create).not.toHaveBeenCalled();
    expect(reportProgress).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "summary",
        message: "Summary waits for source review",
      }),
    );
  });

  it("generates once any source is accepted, including automatically", async () => {
    vi.mocked(sourceRepo.findByDossier).mockResolvedValue([
      {
        title: "About",
        capturedExcerpt: "x",
        reviewState: "verified",
        reviewedBy: "system",
        sourceType: "company_site",
      },
    ] as InvestigatorSource[]);
    const reportProgress = vi.fn();

    await runSummaryPhase(makeContext(reportProgress));

    expect(reportProgress).not.toHaveBeenCalledWith(
      expect.objectContaining({ message: "Summary waits for source review" }),
    );
    expect(reportProgress).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Failed to generate company brief" }),
    );
  });
});
