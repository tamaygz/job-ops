import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logInfo: vi.fn(),
}));

vi.mock("@infra/logger", () => ({
  logger: {
    child: vi.fn(() => ({
      info: mocks.logInfo,
    })),
  },
}));

vi.mock("@server/repositories/investigatorDossierRepository", () => ({
  findById: vi.fn(),
}));

vi.mock("@server/repositories/investigatorSourceRepository", () => ({
  findByContentHash: vi.fn(),
  create: vi.fn(),
  findById: vi.fn(),
  update: vi.fn(),
  deleteById: vi.fn(),
  findByDossier: vi.fn(),
}));

vi.mock("./timelineService", () => ({
  writeEvent: vi.fn(),
}));

import * as dossierRepo from "@server/repositories/investigatorDossierRepository";
import * as sourceRepo from "@server/repositories/investigatorSourceRepository";
import type { InvestigatorDossier } from "@shared/types";
import { saveSource, updateSource } from "./sourceService";
import * as timelineService from "./timelineService";

function makeDossier(): InvestigatorDossier {
  return {
    id: "dossier-1",
    tenantId: "tenant-1",
    companyName: "Acme Corp",
    canonicalCompanyKey: "acme corp",
    companyUrl: "https://acme.test",
    normalizedDomain: "acme.test",
    status: "active",
    tags: [],
    lastResearchedAt: null,
    createdFromJobId: null,
    createdAt: "",
    updatedAt: "",
  };
}

describe("sourceService", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("deduplicates an existing source without writing a new timeline event", async () => {
    vi.mocked(dossierRepo.findById).mockResolvedValue(makeDossier());
    vi.mocked(sourceRepo.findByContentHash).mockResolvedValue({
      id: "source-1",
      tenantId: "tenant-1",
      dossierId: "dossier-1",
      runId: null,
      sourceType: "news_article",
      title: "Existing source",
      url: "https://news.example/story",
      sourceHost: "news.example",
      capturedExcerpt: "Acme raised funding.",
      retrievedAt: 123,
      reviewState: "verified",
      reviewerNote: null,
      contentHash: "hash-1",
      confidence: null,
      confidenceReason: null,
      reviewedBy: null,
      createdAt: "",
      updatedAt: "",
    });

    const result = await saveSource("dossier-1", {
      sourceType: "news_article",
      title: "New title",
      url: "https://news.example/story",
      capturedExcerpt: "Acme raised funding.",
      retrievedAt: 123,
    });

    expect(result.deduplicated).toBe(true);
    expect(sourceRepo.create).not.toHaveBeenCalled();
    expect(timelineService.writeEvent).not.toHaveBeenCalled();
  });

  it("creates a source with a derived host and logs review transitions", async () => {
    vi.mocked(dossierRepo.findById).mockResolvedValue(makeDossier());
    vi.mocked(sourceRepo.findByDossier).mockResolvedValue([]);
    vi.mocked(sourceRepo.findByContentHash).mockResolvedValue(null);
    vi.mocked(sourceRepo.create).mockResolvedValue({
      id: "source-2",
      tenantId: "tenant-1",
      dossierId: "dossier-1",
      runId: null,
      sourceType: "company_site",
      title: "Company site",
      url: "https://careers.acme.test/about",
      sourceHost: "careers.acme.test",
      capturedExcerpt: "About Acme",
      retrievedAt: 321,
      reviewState: "unreviewed",
      reviewerNote: null,
      contentHash: "hash-2",
      confidence: null,
      confidenceReason: null,
      reviewedBy: null,
      createdAt: "",
      updatedAt: "",
    });
    vi.mocked(sourceRepo.findById).mockResolvedValue({
      id: "source-2",
      tenantId: "tenant-1",
      dossierId: "dossier-1",
      runId: null,
      sourceType: "company_site",
      title: "Company site",
      url: "https://careers.acme.test/about",
      sourceHost: "careers.acme.test",
      capturedExcerpt: "About Acme",
      retrievedAt: 321,
      reviewState: "unreviewed",
      reviewerNote: null,
      contentHash: "hash-2",
      confidence: null,
      confidenceReason: null,
      reviewedBy: null,
      createdAt: "",
      updatedAt: "",
    });
    vi.mocked(sourceRepo.update).mockResolvedValue({
      id: "source-2",
      tenantId: "tenant-1",
      dossierId: "dossier-1",
      runId: null,
      sourceType: "company_site",
      title: "Company site",
      url: "https://careers.acme.test/about",
      sourceHost: "careers.acme.test",
      capturedExcerpt: "About Acme",
      retrievedAt: 321,
      reviewState: "verified",
      reviewerNote: null,
      contentHash: "hash-2",
      confidence: null,
      confidenceReason: null,
      reviewedBy: null,
      createdAt: "",
      updatedAt: "",
    });

    await saveSource("dossier-1", {
      sourceType: "company_site",
      title: "Company site",
      url: "https://careers.acme.test/about",
      capturedExcerpt: "About Acme",
      retrievedAt: 321,
    });

    expect(sourceRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceHost: "careers.acme.test",
        reviewState: "verified",
        confidence: "high",
        reviewedBy: "system",
      }),
    );
    expect(timelineService.writeEvent).toHaveBeenCalledWith(
      "dossier-1",
      "source_saved",
      expect.any(Object),
      expect.objectContaining({ occurredAt: expect.any(Number) }),
    );

    await updateSource("source-2", { reviewState: "verified" });

    expect(timelineService.writeEvent).toHaveBeenCalledWith(
      "dossier-1",
      "source_reviewed",
      {
        sourceId: "source-2",
        sourceType: "company_site",
        reviewState: "verified",
      },
      expect.objectContaining({ occurredAt: expect.any(Number) }),
    );
  });

  it("leaves unmatched third-party sources for review", async () => {
    vi.mocked(dossierRepo.findById).mockResolvedValue(makeDossier());
    vi.mocked(sourceRepo.findByContentHash).mockResolvedValue(null);
    vi.mocked(sourceRepo.findByDossier).mockResolvedValue([]);
    vi.mocked(sourceRepo.create).mockImplementation(
      async (data) => ({ id: "s", ...data }) as never,
    );

    await saveSource("dossier-1", {
      sourceType: "other_web_page",
      title: "Unrelated",
      url: "https://blog.example/post",
      capturedExcerpt: "Nothing about the company.",
      retrievedAt: 1,
    });

    expect(sourceRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        reviewState: "unreviewed",
        confidence: "low",
        reviewedBy: "system",
      }),
    );
  });

  it("applies a user decision to other undecided sources on the same third-party host", async () => {
    const base = {
      tenantId: "tenant-1",
      dossierId: "dossier-1",
      runId: null,
      sourceType: "review_site" as const,
      title: "Reviews",
      url: "https://glassdoor.com/x",
      sourceHost: "www.glassdoor.com",
      capturedExcerpt: "x",
      retrievedAt: 1,
      reviewerNote: null,
      contentHash: null,
      confidence: "low" as const,
      confidenceReason: null,
      createdAt: "",
      updatedAt: "",
    };
    vi.mocked(dossierRepo.findById).mockResolvedValue(makeDossier());
    vi.mocked(sourceRepo.findById).mockResolvedValue({
      ...base,
      id: "a",
      reviewState: "unreviewed",
      reviewedBy: "system",
    });
    vi.mocked(sourceRepo.update).mockImplementation(
      async (id, data) =>
        ({
          ...base,
          id,
          reviewState: "rejected",
          reviewedBy: "user",
          ...Object.fromEntries(
            Object.entries(data).filter(([, v]) => v !== undefined),
          ),
        }) as never,
    );
    vi.mocked(sourceRepo.findByDossier).mockResolvedValue([
      { ...base, id: "a", reviewState: "rejected", reviewedBy: "user" },
      { ...base, id: "b", reviewState: "unreviewed", reviewedBy: "system" },
      { ...base, id: "c", reviewState: "verified", reviewedBy: "user" },
      {
        ...base,
        id: "d",
        sourceHost: "crunchbase.com",
        reviewState: "unreviewed",
        reviewedBy: "system",
      },
    ]);

    await updateSource("a", { reviewState: "rejected" });

    const updatedIds = vi.mocked(sourceRepo.update).mock.calls.map((c) => c[0]);
    expect(updatedIds).toEqual(["a", "b"]);
    expect(sourceRepo.update).toHaveBeenCalledWith(
      "b",
      expect.objectContaining({
        reviewState: "rejected",
        reviewedBy: "system",
      }),
    );
  });
});
