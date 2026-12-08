import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  ai: vi.fn(),
  regex: vi.fn(),
}));

vi.mock("./webSearchPeopleProvider", () => ({
  webSearchPeopleProvider: {
    id: "web_search_people",
    displayName: "People web search",
    run: mocks.search,
  },
}));
vi.mock("./aiExtractProvider", () => ({
  aiExtractPeopleProvider: {
    id: "ai_extract",
    displayName: "AI people extraction",
    run: mocks.ai,
  },
}));
vi.mock("./sourceTextProvider", () => ({
  sourceTextPeopleProvider: {
    id: "source_text",
    displayName: "Source text people extraction",
    run: mocks.regex,
  },
}));

import type { InvestigatorGatherContext } from "../types";
import { runPeopleProviders } from "./index";

const reportProgress = vi.fn();
const context = (peopleProviders: string[]) =>
  ({
    runId: "run-1",
    dossierId: "dossier-1",
    settings: { peopleProviders },
    reportProgress,
  }) as unknown as InvestigatorGatherContext;

const ALL = ["source_text", "ai_extract", "web_search_people"];

describe("runPeopleProviders", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.search.mockResolvedValue({ status: "success" });
    mocks.regex.mockResolvedValue({ status: "success", createdCount: 1 });
  });

  it("runs search before AI and skips regex when AI succeeds", async () => {
    const order: string[] = [];
    mocks.search.mockImplementation(async () => {
      order.push("search");
      return { status: "success" };
    });
    mocks.ai.mockImplementation(async () => {
      order.push("ai");
      return { status: "success", createdCount: 3 };
    });

    const result = await runPeopleProviders(context(ALL));

    expect(order).toEqual(["search", "ai"]);
    expect(mocks.regex).not.toHaveBeenCalled();
    expect(result).toEqual({ createdCount: 3, failures: [] });
    expect(reportProgress).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Regex extraction skipped: AI extraction succeeded",
      }),
    );
  });

  it("falls back to regex when AI fails, without failing the run", async () => {
    mocks.ai.mockResolvedValue({ status: "failed", message: "LLM down" });

    const result = await runPeopleProviders(context(ALL));

    expect(mocks.regex).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ createdCount: 1, failures: [] });
  });

  it("falls back to regex when AI throws", async () => {
    mocks.ai.mockRejectedValue(new Error("boom"));

    const result = await runPeopleProviders(context(ALL));

    expect(mocks.regex).toHaveBeenCalledTimes(1);
    expect(result.failures).toEqual([]);
  });

  it("reports the AI failure when the regex fallback also fails", async () => {
    mocks.ai.mockResolvedValue({ status: "failed", message: "LLM down" });
    mocks.regex.mockResolvedValue({ status: "failed", message: "regex" });

    const result = await runPeopleProviders(context(ALL));

    expect(result.failures).toEqual(["LLM down", "regex"]);
  });

  it("runs regex when AI is disabled", async () => {
    const result = await runPeopleProviders(context(["source_text"]));

    expect(mocks.ai).not.toHaveBeenCalled();
    expect(mocks.regex).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ createdCount: 1, failures: [] });
  });
});
