import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchPageText: vi.fn(),
  saveSource: vi.fn(),
  writeEvent: vi.fn(),
}));

vi.mock("../utils/html", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../utils/html")>()),
  fetchPageText: mocks.fetchPageText,
}));

vi.mock("@server/services/investigator/sourceService", () => ({
  saveSource: mocks.saveSource,
}));

vi.mock("@server/services/investigator/timelineService", () => ({
  writeEvent: mocks.writeEvent,
}));

import type { InvestigatorGatherContext } from "../types";
import {
  companySiteProvider,
  discoverPeopleLinks,
} from "./companySiteProvider";

const page = (links: Array<{ url: string; text: string }> = []) => ({
  title: "Acme",
  description: "",
  text: "x".repeat(300),
  links,
});

const context = {
  runId: "run-1",
  dossierId: "dossier-1",
  dossier: { companyUrl: "https://acme.com", companyName: "Acme" },
} as unknown as InvestigatorGatherContext;

describe("companySiteProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.writeEvent.mockResolvedValue(undefined);
    mocks.saveSource.mockResolvedValue({ deduplicated: false });
    mocks.fetchPageText.mockImplementation(async (url: string) =>
      url === "https://acme.com/"
        ? page([
            { url: "https://www.acme.com/unser-team", text: "Unser Team" },
            { url: "https://acme.com/blog/1", text: "Meet our founders" },
            { url: "https://acme.com/pricing", text: "Pricing" },
            { url: "https://evil.com/team", text: "Team" },
            { url: "https://acme.com/team#top", text: "Team" },
          ])
        : null,
    );
  });

  it("fetches people paths, the imprint and discovered same-host people links", async () => {
    await companySiteProvider.run(context);

    const fetched = mocks.fetchPageText.mock.calls.map(([url]) => url);
    expect(fetched).toEqual(
      expect.arrayContaining([
        "https://acme.com/leadership",
        "https://acme.com/our-team",
        "https://acme.com/impressum",
        "https://acme.com/imprint",
        "https://www.acme.com/unser-team",
        "https://acme.com/blog/1",
      ]),
    );
    expect(fetched).not.toContain("https://acme.com/pricing");
    expect(fetched).not.toContain("https://evil.com/team");
    expect(fetched).not.toContain("https://acme.com/team#top");
    expect(new Set(fetched).size).toBe(fetched.length);
    expect(mocks.saveSource).toHaveBeenCalledTimes(1);
  });
});

describe("discoverPeopleLinks", () => {
  it("keeps same-host public links only and respects the limit", () => {
    const links = [
      { url: "https://acme.com/people", text: "" },
      { url: "http://127.0.0.1/team", text: "Team" },
      { url: "https://sub.acme.com/team", text: "Team" },
      { url: "mailto:team@acme.com", text: "Team" },
      { url: "https://acme.com/a", text: "Leadership" },
      { url: "https://acme.com/b", text: "About" },
    ];
    expect(
      discoverPeopleLinks(links, "https://acme.com", new Set(), 2),
    ).toEqual(["https://acme.com/people", "https://acme.com/a"]);
  });
});
