import type { InvestigatorSource } from "@shared/types";
import { describe, expect, it } from "vitest";
import {
  buildCorpus,
  buildEvidence,
  findUnsupportedDetails,
  fixCitations,
  removeUnsupported,
  sourceListMarkdown,
  verifyFacts,
  verifyHypotheses,
} from "./summaryGrounding";

const source = (id: string, title: string, excerpt: string, url?: string) =>
  ({
    id,
    title,
    capturedExcerpt: excerpt,
    url: url ?? null,
    sourceHost: url ? new URL(url).hostname : null,
    sourceType: "company_site",
  }) as InvestigatorSource;

const evidence = buildEvidence(
  [
    source(
      "s1",
      "About Docplanner",
      "Docplanner was founded in 2012 and operates in 13 countries. Our API version is 1.23.1.",
      "https://www.docplanner.com/about",
    ),
    source(
      "s2",
      "Careers",
      "We are hiring a Staff Engineer (100% Remote within Poland). Contact Anna Kowalska, Talent Partner.",
    ),
  ],
  10,
  500,
);
const corpus = buildCorpus(evidence, [
  "Docplanner",
  "https://www.docplanner.com",
]);

describe("findUnsupportedDetails", () => {
  it("accepts details copied from the sources", () => {
    expect(
      findUnsupportedDetails(
        "Docplanner, founded in 2012, operates in 13 countries [1]. Anna Kowalska hires remote staff in Poland [2]. See https://www.docplanner.com/about.",
        corpus,
      ),
    ).toEqual([]);
  });

  it("flags invented numbers, names and links", () => {
    const found = findUnsupportedDetails(
      "Docplanner raised €95 million in 2019 [1]. CEO Mariusz Gralewski founded it. Docs at https://docs.example.org.",
      corpus,
    ).map((d) => `${d.kind}:${d.value}`);
    expect(found).toEqual(
      expect.arrayContaining([
        "number:95",
        "number:2019",
        "name:CEO Mariusz Gralewski",
        "link:https://docs.example.org",
      ]),
    );
  });

  it("does not match a number inside a longer one", () => {
    expect(findUnsupportedDetails("It has 201 staff.", corpus)).toEqual([
      { kind: "number", value: "201" },
    ]);
  });

  it("ignores headings, citations, possessives and generic role titles", () => {
    expect(
      findUnsupportedDetails(
        "## Executive Leadership & Recent News\nDocplanner's Chief Executive Officer is not named in the sources [2].",
        corpus,
      ),
    ).toEqual([]);
  });
});

it("ignores bold lead-in labels and hyphenated words made of known parts", () => {
  expect(
    findUnsupportedDetails(
      "- **API-First Platform Growth**: Docplanner hires a Staff Engineer [2].\nA Remote-staff Poland-hiring Docplanner role [2].",
      corpus,
    ),
  ).toEqual([]);
});

describe("removeUnsupported", () => {
  it("does not split sentences inside version numbers or domains", () => {
    const { removed } = removeUnsupported(
      "Docplanner provides an API at version 1.23.1 on docplanner.com [1].",
      corpus,
    );
    expect(removed).toEqual([]);
  });

  it("drops only the sentences and list items with invented details", () => {
    const { text, removed } = removeUnsupported(
      [
        "## Overview",
        "Docplanner was founded in 2012 [1]. It has 4,000 employees [1].",
        "- Hiring a Staff Engineer in Poland [2]",
        "- CEO is Mariusz Gralewski",
      ].join("\n"),
      corpus,
    );
    expect(text).toBe(
      "## Overview\nDocplanner was founded in 2012 [1].\n- Hiring a Staff Engineer in Poland [2]",
    );
    expect(removed).toEqual([
      "It has 4,000 employees [1].",
      "CEO is Mariusz Gralewski",
    ]);
  });
});

describe("fixCitations / sourceListMarkdown", () => {
  it("removes citations to missing sources and lists the cited ones", () => {
    const { text, cited } = fixCitations("A [1]. B [7]. C [2][1].", 2);
    expect(text).toBe("A [1]. B . C [2][1].");
    expect([...cited]).toEqual([1, 2]);
    expect(sourceListMarkdown(evidence, cited)).toContain(
      "1. [About Docplanner](https://www.docplanner.com/about)",
    );
  });
});

describe("verifyFacts", () => {
  it("keeps facts proven by a verbatim quote and attaches source ids", () => {
    const { kept, dropped } = verifyFacts(
      [
        {
          statement: "Founded in 2012",
          sources: [1],
          quote: "founded in 2012",
        },
        // quote not in the cited source
        {
          statement: "Operates in 13 countries",
          sources: [2],
          quote: "operates in 13 countries",
        },
        // invented quote
        {
          statement: "Raised a Series F",
          sources: [1],
          quote: "raised a series F round",
        },
        // quote fine but statement adds an invented number
        {
          statement: "Founded in 2012 with 50 staff",
          sources: [1],
          quote: "founded in 2012",
        },
        // nonexistent source
        {
          statement: "Founded in 2012",
          sources: [9],
          quote: "founded in 2012",
        },
        "not an object",
      ],
      evidence,
      corpus,
    );
    expect(kept).toEqual([
      { statement: "Founded in 2012 [1]", sourceIds: ["s1"] },
    ]);
    expect(dropped).toBe(5);
  });
});

describe("verifyHypotheses", () => {
  it("requires real sources and no invented details", () => {
    expect(
      verifyHypotheses(
        [
          {
            statement: "Likely investing in platform security",
            basedOn: [2, 9],
          },
          { statement: "Probably plans an IPO in 2027", basedOn: [1] },
          { statement: "Unsourced guess", basedOn: [] },
        ],
        evidence,
        corpus,
      ),
    ).toEqual([
      {
        statement: "Likely investing in platform security [2]",
        sourceIds: ["s2"],
      },
    ]);
  });
});
