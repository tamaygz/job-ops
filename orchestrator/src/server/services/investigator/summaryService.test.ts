import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@server/repositories/settings", () => ({
  getSetting: vi.fn(),
}));

vi.mock("@server/repositories/investigatorDossierRepository", () => ({
  findById: vi.fn(),
}));

vi.mock("@server/repositories/investigatorSourceRepository", () => ({
  findByDossier: vi.fn(),
}));

vi.mock("@server/repositories/investigatorPeopleRepository", () => ({
  findByDossier: vi.fn().mockResolvedValue([]),
}));

vi.mock("@server/repositories/investigatorSummaryRepository", () => ({
  create: vi.fn(),
}));

vi.mock("./timelineService", () => ({
  writeEvent: vi.fn(),
}));

vi.mock("@server/services/modelSelection", () => ({
  createConfiguredLlmService: vi.fn(),
  resolveLlmModel: vi.fn(),
}));

import * as dossierRepo from "@server/repositories/investigatorDossierRepository";
import * as peopleRepo from "@server/repositories/investigatorPeopleRepository";
import * as sourceRepo from "@server/repositories/investigatorSourceRepository";
import * as summaryRepo from "@server/repositories/investigatorSummaryRepository";
import * as settingsRepo from "@server/repositories/settings";
import {
  buildSummaryPrompt,
  isSummarySource,
  regenerateSummary,
} from "@server/services/investigator/summaryService";
import {
  createConfiguredLlmService,
  resolveLlmModel,
} from "@server/services/modelSelection";
import type {
  InvestigatorPerson,
  InvestigatorSource,
  InvestigatorSummary,
} from "@shared/types";
import * as timelineService from "./timelineService";

describe("investigator summaryService", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("uses configured investigator summary settings for LLM prompts", async () => {
    vi.mocked(settingsRepo.getSetting).mockImplementation(async (key) => {
      switch (key) {
        case "investigatorSummarySystemPromptTemplate":
          return "Use concise dossier analysis output.";
        case "investigatorSummarySourceLimit":
          return "2";
        case "investigatorSummaryExcerptMaxChars":
          return "120";
        default:
          return null;
      }
    });

    vi.mocked(dossierRepo.findById).mockResolvedValue({
      id: "dossier-1",
      tenantId: "tenant-1",
      companyName: "Acme",
      canonicalCompanyKey: "acme",
      companyUrl: "https://acme.example",
      normalizedDomain: "acme.example",
      status: "active",
      tags: [],
      lastResearchedAt: null,
      createdFromJobId: null,
      createdAt: "",
      updatedAt: "",
    });

    vi.mocked(sourceRepo.findByDossier).mockResolvedValue([
      {
        id: "source-1",
        tenantId: "tenant-1",
        dossierId: "dossier-1",
        runId: null,
        sourceType: "other_web_page",
        title: "Source 1",
        url: null,
        sourceHost: null,
        capturedExcerpt: "A".repeat(300),
        retrievedAt: 0,
        reviewState: "verified",
        reviewerNote: null,
        contentHash: null,
        createdAt: "",
        updatedAt: "",
      },
      {
        id: "source-2",
        tenantId: "tenant-1",
        dossierId: "dossier-1",
        runId: null,
        sourceType: "other_web_page",
        title: "Source 2",
        url: null,
        sourceHost: null,
        capturedExcerpt: "B".repeat(300),
        retrievedAt: 0,
        reviewState: "verified",
        reviewerNote: null,
        contentHash: null,
        createdAt: "",
        updatedAt: "",
      },
      {
        id: "source-3",
        tenantId: "tenant-1",
        dossierId: "dossier-1",
        runId: null,
        sourceType: "other_web_page",
        title: "Source 3",
        url: null,
        sourceHost: null,
        capturedExcerpt: "C".repeat(300),
        retrievedAt: 0,
        reviewState: "low_confidence",
        reviewerNote: null,
        contentHash: null,
        createdAt: "",
        updatedAt: "",
      },
    ] as InvestigatorSource[]);

    const createdSummary: InvestigatorSummary = {
      id: "summary-1",
      tenantId: "tenant-1",
      dossierId: "dossier-1",
      runId: null,
      summaryType: "company_brief",
      title: "Company Brief",
      bodyMarkdown: "Configured summary body",
      factsJson: [{ statement: "Fact 1", sourceIds: [] }],
      hypothesesJson: [{ statement: "Hypothesis 1", sourceIds: [] }],
      reviewState: "draft",
      version: 1,
      createdAt: "",
      updatedAt: "",
    };
    vi.mocked(summaryRepo.create).mockResolvedValue(createdSummary);
    vi.mocked(timelineService.writeEvent).mockResolvedValue(undefined);
    vi.mocked(resolveLlmModel).mockResolvedValue("test-model");

    const callJson = vi.fn().mockResolvedValue({
      success: true,
      data: {
        summary: "Configured summary body",
        facts: ["Fact 1"],
        hypotheses: ["Hypothesis 1"],
      },
    });
    const llmServiceMock = {
      callJson,
    } as unknown as Awaited<ReturnType<typeof createConfiguredLlmService>>;
    vi.mocked(createConfiguredLlmService).mockResolvedValue(llmServiceMock);

    await regenerateSummary("dossier-1", "company_brief");

    expect(callJson).toHaveBeenCalledTimes(1);
    const [[input]] = callJson.mock.calls as Array<
      [{ messages: Array<{ role: string; content: string }> }]
    >;
    expect(input.messages[0]?.content).toBe(
      "Use concise dossier analysis output.",
    );
    expect(input.messages[1]?.content).toContain("[2]");
    expect(input.messages[1]?.content).not.toContain("[3]");
    expect(input.messages[1]?.content).not.toContain("A".repeat(121));
    expect(vi.mocked(summaryRepo.create)).toHaveBeenCalledWith(
      expect.objectContaining({
        bodyMarkdown: "Configured summary body",
        title: "Company Brief",
      }),
    );
  });

  it("includes driving research question section only when provided", () => {
    const sources = [
      {
        id: "source-1",
        tenantId: "tenant-1",
        dossierId: "dossier-1",
        runId: null,
        sourceType: "other_web_page",
        title: "Source 1",
        url: null,
        sourceHost: null,
        capturedExcerpt: "excerpt",
        retrievedAt: 0,
        reviewState: "verified",
        reviewerNote: null,
        contentHash: null,
        createdAt: "",
        updatedAt: "",
      },
    ] as InvestigatorSource[];

    const promptWithQuestion = buildSummaryPrompt(
      "Acme",
      null,
      sources,
      "company_brief",
      undefined,
      "What should I focus on?",
    );
    expect(promptWithQuestion).toContain("## Driving Research Question");
    expect(promptWithQuestion).toContain("What should I focus on?");

    const promptWithoutQuestion = buildSummaryPrompt(
      "Acme",
      null,
      sources,
      "company_brief",
    );
    expect(promptWithoutQuestion).not.toContain("## Driving Research Question");
  });

  it("honors source and excerpt settings up to the registry limits", () => {
    const sources = Array.from({ length: 22 }, (_, i) => ({
      id: `source-${i + 1}`,
      tenantId: "tenant-1",
      dossierId: "dossier-1",
      runId: null,
      sourceType: "other_web_page",
      title: `Source ${i + 1}`,
      url: null,
      sourceHost: null,
      capturedExcerpt: "A".repeat(2500),
      retrievedAt: 0,
      reviewState: "verified",
      reviewerNote: null,
      contentHash: null,
      createdAt: "",
      updatedAt: "",
    })) as InvestigatorSource[];

    const prompt = buildSummaryPrompt("Acme", null, sources, "company_brief", {
      sourceLimit: 20,
      excerptMaxChars: 2000,
    });

    expect(prompt).toContain("[20]");
    expect(prompt).not.toContain("[21]");
    expect(prompt).toContain("A".repeat(2000));
    expect(prompt).not.toContain("A".repeat(2001));
  });

  it("throws and saves nothing when the LLM payload is invalid", async () => {
    vi.mocked(settingsRepo.getSetting).mockResolvedValue(null);
    vi.mocked(dossierRepo.findById).mockResolvedValue({
      id: "dossier-1",
      tenantId: "tenant-1",
      companyName: "Acme",
      canonicalCompanyKey: "acme",
      companyUrl: null,
      normalizedDomain: null,
      status: "active",
      tags: [],
      lastResearchedAt: null,
      createdFromJobId: null,
      createdAt: "",
      updatedAt: "",
    });
    vi.mocked(sourceRepo.findByDossier).mockResolvedValue([
      { title: "S", capturedExcerpt: "x", reviewState: "verified" },
    ] as InvestigatorSource[]);
    vi.mocked(timelineService.writeEvent).mockResolvedValue(undefined);
    vi.mocked(resolveLlmModel).mockResolvedValue("test-model");
    vi.mocked(createConfiguredLlmService).mockResolvedValue({
      callJson: vi.fn().mockResolvedValue({
        success: true,
        data: { summary: 123, facts: "invalid", hypotheses: null },
      }),
    } as unknown as Awaited<ReturnType<typeof createConfiguredLlmService>>);

    await expect(
      regenerateSummary("dossier-1", "company_brief"),
    ).rejects.toMatchObject({ status: 502 });
    expect(summaryRepo.create).not.toHaveBeenCalled();
    expect(timelineService.writeEvent).not.toHaveBeenCalled();
  });

  it("refuses to generate a summary when no source is reviewed", async () => {
    vi.mocked(dossierRepo.findById).mockResolvedValue({
      id: "dossier-1",
      companyName: "Acme",
      companyUrl: null,
    } as never);
    vi.mocked(sourceRepo.findByDossier).mockResolvedValue([
      {
        title: "S",
        capturedExcerpt: "x",
        reviewState: "unreviewed",
        sourceType: "other_web_page",
        sourceHost: "example.com",
      },
    ] as InvestigatorSource[]);

    await expect(
      regenerateSummary("dossier-1", "company_brief"),
    ).rejects.toMatchObject({
      status: 422,
      message:
        "No usable sources yet. Mark at least one source Verified or Low confidence before generating a summary.",
    });
    expect(summaryRepo.create).not.toHaveBeenCalled();
  });

  it("lists the dossier's people in the people brief prompt", async () => {
    vi.mocked(settingsRepo.getSetting).mockResolvedValue(null);
    vi.mocked(dossierRepo.findById).mockResolvedValue({
      id: "dossier-1",
      companyName: "Acme",
      companyUrl: null,
    } as never);
    vi.mocked(sourceRepo.findByDossier).mockResolvedValue([
      { title: "S", capturedExcerpt: "x", reviewState: "verified" },
    ] as InvestigatorSource[]);
    vi.mocked(peopleRepo.findByDossier).mockResolvedValue([
      ...Array.from({ length: 60 }, (_, i) => ({
        fullName: `Employee ${i}`,
        title: null,
        personType: "employee",
      })),
      { fullName: "Jane Doe", title: "CTO", personType: "hiring_manager" },
    ] as InvestigatorPerson[]);
    vi.mocked(summaryRepo.create).mockResolvedValue({
      id: "summary-1",
    } as InvestigatorSummary);
    vi.mocked(resolveLlmModel).mockResolvedValue("test-model");
    const callJson = vi.fn().mockResolvedValue({
      success: true,
      data: { summary: "Body", facts: [], hypotheses: [] },
    });
    vi.mocked(createConfiguredLlmService).mockResolvedValue({
      callJson,
    } as unknown as Awaited<ReturnType<typeof createConfiguredLlmService>>);

    await regenerateSummary("dossier-1", "people_brief");

    const [[input]] = callJson.mock.calls as Array<
      [{ messages: Array<{ role: string; content: string }> }]
    >;
    const content = input.messages[1]?.content ?? "";
    expect(content).toContain("## People\n- Jane Doe, CTO (hiring manager)");
    // Capped at 50: Jane plus 49 employees.
    expect(content.match(/^- /gm)).toHaveLength(50);
  });
});

describe("isSummarySource", () => {
  const src = (over: Partial<InvestigatorSource>) =>
    ({
      reviewState: "unreviewed",
      sourceType: "other_web_page",
      sourceHost: "example.com",
      ...over,
    }) as InvestigatorSource;
  const url = "https://www.docplanner.com";

  it.each([
    [{ reviewState: "verified" }, true],
    [{ reviewState: "low_confidence" }, true],
    [{ reviewState: "rejected", sourceType: "company_site" }, false],
    [{ reviewState: "outdated", sourceHost: "docplanner.com" }, false],
    [{ sourceType: "company_site" }, true],
    [{ sourceType: "job_metadata" }, true],
    [{ sourceHost: "docplanner.com" }, true],
    [{ sourceHost: "www.docplanner.com" }, true],
    [{ sourceHost: "integrations.docplanner.com" }, true],
    [{ sourceHost: "notdocplanner.com" }, false],
    [{}, false],
  ] as const)("%o -> %s", (over, expected) => {
    expect(isSummarySource(src(over as Partial<InvestigatorSource>), url)).toBe(
      expected,
    );
  });

  it("does not trust third-party hosts when the dossier has no company URL", () => {
    expect(isSummarySource(src({ sourceHost: "docplanner.com" }), null)).toBe(
      false,
    );
  });
});
