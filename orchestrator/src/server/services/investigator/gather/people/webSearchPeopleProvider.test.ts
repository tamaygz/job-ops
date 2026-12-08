import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runWebSearch: vi.fn(),
  saveSource: vi.fn(),
  writeEvent: vi.fn(),
}));

vi.mock("@server/services/web-search/service", () => ({
  runWebSearch: mocks.runWebSearch,
}));

vi.mock("@server/services/investigator/sourceService", () => ({
  saveSource: mocks.saveSource,
}));

vi.mock("@server/services/investigator/timelineService", () => ({
  writeEvent: mocks.writeEvent,
}));

import type { InvestigatorGatherContext } from "../types";
import { webSearchPeopleProvider } from "./webSearchPeopleProvider";

const context = {
  runId: "run-1",
  dossierId: "dossier-1",
  dossier: { companyName: "Acme", companyUrl: null },
} as unknown as InvestigatorGatherContext;

const search = (results: unknown[], providersAttempted = 1) => ({
  results,
  failures: [],
  skipped: providersAttempted ? [] : ["No web search providers configured"],
  providersAttempted,
  providerOutcomes: [],
});

describe("webSearchPeopleProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.writeEvent.mockResolvedValue(undefined);
    mocks.saveSource.mockResolvedValue({ deduplicated: false });
  });

  it("runs the three people queries and saves results as sources", async () => {
    mocks.runWebSearch.mockResolvedValue(
      search([
        {
          title: "Jane Doe - CTO - Acme | LinkedIn",
          snippet: "Experience: Acme",
          url: "https://www.linkedin.com/in/janedoe",
        },
        { title: "Acme team", snippet: "Meet us", url: "https://acme.com/t" },
        { title: "No snippet", snippet: "", url: "https://x.com" },
      ]),
    );

    const result = await webSearchPeopleProvider.run(context);

    expect(mocks.runWebSearch.mock.calls.map(([q]) => q)).toEqual([
      'site:linkedin.com/in "Acme"',
      '"Acme" (CEO OR founder OR "managing director" OR CTO OR "head of")',
      '"Acme" (recruiter OR "talent acquisition" OR "hiring manager")',
    ]);
    expect(mocks.writeEvent).toHaveBeenCalledTimes(3);
    expect(mocks.writeEvent.mock.calls[0][1]).toBe("search_queried");
    expect(mocks.saveSource).toHaveBeenCalledTimes(6);
    expect(mocks.saveSource.mock.calls[0][1]).toMatchObject({
      sourceType: "public_profile",
      url: "https://www.linkedin.com/in/janedoe",
      capturedExcerpt: "Jane Doe - CTO - Acme | LinkedIn\nExperience: Acme",
    });
    expect(mocks.saveSource.mock.calls[1][1].sourceType).toBe("other_web_page");
    expect(result.status).toBe("success");
  });

  it("is skipped without configured search providers", async () => {
    mocks.runWebSearch.mockResolvedValue(search([], 0));

    const result = await webSearchPeopleProvider.run(context);

    expect(result.status).toBe("skipped");
    expect(mocks.runWebSearch).toHaveBeenCalledTimes(1);
    expect(mocks.saveSource).not.toHaveBeenCalled();
  });
});
