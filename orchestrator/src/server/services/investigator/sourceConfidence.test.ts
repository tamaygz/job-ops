import type { InvestigatorSource, ReviewState } from "@shared/types";
import { describe, expect, it } from "vitest";
import {
  companyNameKey,
  type ScoreInput,
  scoreSource,
  userHostDecisions,
} from "./sourceConfidence";

const dossier = {
  companyName: "Docplanner Group",
  companyUrl: "https://www.docplanner.com",
};

const input = (over: Partial<ScoreInput>): ScoreInput => ({
  sourceType: "other_web_page",
  sourceHost: "example.com",
  url: "https://example.com/page",
  title: "Some page",
  capturedExcerpt: "Nothing relevant here.",
  ...over,
});

describe("scoreSource", () => {
  it.each([
    [{ sourceType: "company_site" } as const, "verified", "high"],
    [{ sourceType: "job_metadata" } as const, "verified", "high"],
    [{ sourceType: "manual_note" } as const, "verified", "high"],
    [{ sourceHost: "docplanner.com" }, "verified", "high"],
    [{ sourceHost: "www.docplanner.com" }, "verified", "high"],
    [{ sourceHost: "integrations.docplanner.com" }, "verified", "high"],
    [
      {
        url: "https://www.linkedin.com/company/docplanner/",
        sourceHost: "www.linkedin.com",
      },
      "verified",
      "medium",
    ],
    [{ title: "Docplanner raises Series F" }, "verified", "medium"],
    [
      { capturedExcerpt: "Founded in 2012, Docplanner now..." },
      "verified",
      "medium",
    ],
    [{ sourceHost: "notdocplanner.com" }, "unreviewed", "low"],
    [{ title: "Docplannerish clinic tools" }, "unreviewed", "low"],
    [{}, "unreviewed", "low"],
  ] as const)("%o -> %s/%s", (over, reviewState, confidence) => {
    const score = scoreSource(input(over), dossier);
    expect(score.reviewState).toBe(reviewState);
    expect(score.confidence).toBe(confidence);
    expect(score.confidenceReason).toBeTruthy();
  });

  it("inherits the user's decision for a third-party host", () => {
    const decisions = new Map<string, ReviewState>([
      ["glassdoor.com", "rejected"],
    ]);
    const score = scoreSource(
      input({ sourceHost: "www.glassdoor.com", title: "Docplanner reviews" }),
      dossier,
      decisions,
    );
    expect(score.reviewState).toBe("rejected");
  });

  it("never lets a host decision override the company domain", () => {
    const decisions = new Map<string, ReviewState>([
      ["docplanner.com", "rejected"],
    ]);
    expect(
      scoreSource(input({ sourceHost: "docplanner.com" }), dossier, decisions)
        .reviewState,
    ).toBe("verified");
  });

  it("does not name-match very short company names", () => {
    const score = scoreSource(input({ title: "Ada lovelace biography" }), {
      companyName: "Ada",
      companyUrl: null,
    });
    expect(score.reviewState).toBe("unreviewed");
  });
});

describe("companyNameKey", () => {
  it("strips legal suffixes and punctuation", () => {
    expect(companyNameKey("Docplanner Group S.L.")).toBe("docplanner");
    expect(companyNameKey("Acme Robotics GmbH")).toBe("acme robotics");
    expect(companyNameKey("Bolt")).toBe("bolt");
    expect(companyNameKey("Ada Inc.")).toBeNull();
  });
});

describe("userHostDecisions", () => {
  const src = (over: Partial<InvestigatorSource>) =>
    ({
      sourceHost: "glassdoor.com",
      reviewState: "verified",
      reviewedBy: "user",
      updatedAt: "2026-12-01T00:00:00Z",
      ...over,
    }) as InvestigatorSource;

  it("keeps the newest user decision per third-party host", () => {
    const decisions = userHostDecisions(
      [
        src({ reviewState: "verified", updatedAt: "2026-12-01T00:00:00Z" }),
        src({ reviewState: "rejected", updatedAt: "2026-12-02T00:00:00Z" }),
        src({ sourceHost: "crunchbase.com", reviewedBy: "system" }),
        src({ sourceHost: "docplanner.com", reviewState: "rejected" }),
      ],
      dossier.companyUrl,
    );
    expect([...decisions]).toEqual([["glassdoor.com", "rejected"]]);
  });
});
