import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSetting: vi.fn(),
}));

vi.mock("@server/repositories/settings", () => ({
  getSetting: mocks.getSetting,
}));

import { loadInvestigatorGatherSettings } from "./settings";

describe("investigator/gather/settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSetting.mockResolvedValue(null);
  });

  it("keeps configured source providers when web_search is already enabled", async () => {
    mocks.getSetting.mockImplementation(async (key: string) => {
      if (key === "investigatorSourceProviders") {
        return JSON.stringify(["linked_jobs", "company_site", "web_search"]);
      }
      return null;
    });

    const settings = await loadInvestigatorGatherSettings();

    expect(settings.sourceProviders).toEqual([
      "linked_jobs",
      "company_site",
      "web_search",
    ]);
  });

  it("returns stored source providers unchanged (legacy fix-up is a DB migration)", async () => {
    mocks.getSetting.mockImplementation(async (key: string) => {
      if (key === "investigatorSourceProviders") {
        return JSON.stringify(["linked_jobs", "company_site"]);
      }
      if (key === "webSearchProviders") {
        return JSON.stringify(["searxng", "brave"]);
      }
      return null;
    });

    const settings = await loadInvestigatorGatherSettings();

    expect(settings.sourceProviders).toEqual(["linked_jobs", "company_site"]);
    expect(mocks.getSetting).not.toHaveBeenCalledWith("webSearchProviders");
  });

  it("falls back to defaults when nothing is stored", async () => {
    const settings = await loadInvestigatorGatherSettings();

    expect(settings.sourceProviders.length).toBeGreaterThan(0);
    expect(settings.peopleProviders.length).toBeGreaterThan(0);
    expect(settings.salaryProviders.length).toBeGreaterThan(0);
  });
});
