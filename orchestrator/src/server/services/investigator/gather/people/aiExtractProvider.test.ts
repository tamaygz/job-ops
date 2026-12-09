import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findSources: vi.fn(),
  findPeople: vi.fn(),
  createPerson: vi.fn(),
  callJson: vi.fn(),
  createLlm: vi.fn(),
}));

vi.mock("@server/repositories/investigatorSourceRepository", () => ({
  findByDossier: mocks.findSources,
}));
vi.mock("@server/repositories/investigatorPeopleRepository", () => ({
  findByDossier: mocks.findPeople,
}));
vi.mock("@server/services/investigator/peopleService", () => ({
  createPerson: mocks.createPerson,
}));
vi.mock("@server/services/modelSelection", () => ({
  resolveLlmModel: vi.fn().mockResolvedValue("test-model"),
  createConfiguredLlmService: mocks.createLlm,
}));

import type { InvestigatorGatherContext } from "../types";
import { aiExtractPeopleProvider, buildChunks } from "./aiExtractProvider";

const context = {
  runId: "run-1",
  dossierId: "dossier-1",
  dossier: { companyName: "Acme", companyUrl: null },
} as unknown as InvestigatorGatherContext;

const source = (id: string, excerpt: string, extra: object = {}) => ({
  id,
  title: `Source ${id}`,
  url: `https://acme.com/${id}`,
  sourceType: "other_web_page",
  reviewState: "verified",
  capturedExcerpt: excerpt,
  ...extra,
});

const person = (fullName: string, sourceIndex: number, title = "CTO") => ({
  fullName,
  title,
  personType: "executive",
  sourceIndex,
  evidence: `${fullName}, ${title}`,
});

const respond = (people: unknown[]) =>
  mocks.callJson.mockResolvedValueOnce({ success: true, data: { people } });

describe("aiExtractPeopleProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findPeople.mockResolvedValue([]);
    mocks.createPerson.mockResolvedValue({});
    mocks.createLlm.mockResolvedValue({ callJson: mocks.callJson });
  });

  it("keeps only names grounded in the cited source and dedupes", async () => {
    mocks.findSources.mockResolvedValue([
      source("s1", "Our team: Jane   Doe, CTO. Max Muster, CEO.", {
        reviewState: "verified",
      }),
      source("s2", "Rejected page naming Ghost Person", {
        reviewState: "rejected",
      }),
    ]);
    mocks.findPeople.mockResolvedValue([
      { fullName: "Max Muster", title: "Founder" },
    ]);
    respond([
      person("jane doe", 1),
      person("Invented Person", 1),
      person("Jane Doe", 2),
      person("Jane Doe", 1),
      person("Max Muster", 1, ""),
    ]);

    const result = await aiExtractPeopleProvider.run(context);

    expect(mocks.createPerson).toHaveBeenCalledTimes(1);
    expect(mocks.createPerson.mock.calls[0][1]).toMatchObject({
      fullName: "jane doe",
      title: "CTO",
      personType: "executive",
      confidenceLabel: "high",
      sourceIds: ["s1"],
    });
    expect(result).toMatchObject({ status: "success", createdCount: 1 });
    const prompt = mocks.callJson.mock.calls[0][0].messages[1].content;
    expect(prompt).not.toContain("Ghost Person");
  });

  it("drops invented roles, fake quotes, first-name-only and partial-word names", async () => {
    mocks.findSources.mockResolvedValue([
      source(
        "s1",
        "Meet Joanna Leeds, Head of People. Our designer Marta joined in May.",
      ),
      source("s2", "Unreviewed page about Unrelated Stranger, CEO", {
        reviewState: "unreviewed",
      }),
    ]);
    respond([
      {
        fullName: "Joanna Leeds",
        title: "Chief People Officer",
        personType: "executive",
        sourceIndex: 1,
        evidence: "Joanna Leeds leads HR globally",
      },
      person("Anna Lee", 1),
      person("Marta", 1, "designer"),
    ]);

    const result = await aiExtractPeopleProvider.run(context);

    expect(mocks.createPerson).toHaveBeenCalledTimes(1);
    expect(mocks.createPerson.mock.calls[0][1]).toMatchObject({
      fullName: "Joanna Leeds",
      title: null, // "Chief ... Officer" isn't in the source
      notes: null, // the "quote" isn't in the source
    });
    expect(result).toMatchObject({ createdCount: 1 });
    const prompt = mocks.callJson.mock.calls[0][0].messages[1].content;
    expect(prompt).not.toContain("Unrelated Stranger");
  });

  it("caps saved people at 25 per run", async () => {
    const names = Array.from({ length: 30 }, (_, i) => `Person Number${i}`);
    mocks.findSources.mockResolvedValue([source("s1", names.join(". "))]);
    respond(names.map((name) => person(name, 1)));

    await aiExtractPeopleProvider.run(context);

    expect(mocks.createPerson).toHaveBeenCalledTimes(25);
  });

  it("sends at most 3 chunks of ~40k chars, priority sources first", () => {
    const sources = [
      ...Array.from({ length: 10 }, (_, i) =>
        source(`web${i}`, "w".repeat(15_000)),
      ),
      source("site", "s".repeat(15_000), { sourceType: "company_site" }),
    ] as never[];

    const chunks = buildChunks(sources);

    expect(chunks).toHaveLength(3);
    expect(chunks[0][0].text).toContain("Source site");
    for (const chunk of chunks) {
      const size = chunk.map((e) => e.text).join("\n\n").length;
      expect(size).toBeLessThanOrEqual(40_000);
    }
  });

  it("fails when every LLM call fails", async () => {
    mocks.findSources.mockResolvedValue([source("s1", "Jane Doe, CTO")]);
    mocks.callJson.mockResolvedValue({ success: false, error: "down" });

    const result = await aiExtractPeopleProvider.run(context);

    expect(result.status).toBe("failed");
    expect(mocks.createPerson).not.toHaveBeenCalled();
  });

  it("fails when no LLM is configured", async () => {
    mocks.findSources.mockResolvedValue([source("s1", "Jane Doe, CTO")]);
    mocks.createLlm.mockRejectedValue(new Error("no provider"));

    const result = await aiExtractPeopleProvider.run(context);

    expect(result.status).toBe("failed");
  });
});
