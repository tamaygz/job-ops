import { describe, expect, it } from "vitest";
import { extractPeopleCandidates, extractSalaryRanges } from "./text";

describe("extractSalaryRanges", () => {
  it("does not duplicate single-amount matches inside range matches", () => {
    const matches = extractSalaryRanges(
      "Compensation range is $120k - $150k per year.",
    );

    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      currency: "USD",
      minAmount: 120000,
      maxAmount: 150000,
      payInterval: "annual",
    });
  });

  it("still captures standalone salary amounts", () => {
    const matches = extractSalaryRanges(
      "This role pays $95k per year with bonus.",
    );

    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      currency: "USD",
      minAmount: 95000,
      maxAmount: 95000,
      payInterval: "annual",
    });
  });

  it.each([
    ["45.000€ - 55.000€", 45000, 55000, "EUR", null],
    ["€60.000 – €80.000", 60000, 80000, "EUR", null],
    ["£50,000 - £60,000", 50000, 60000, "GBP", null],
    ["EUR 60k - 80k", 60000, 80000, "EUR", null],
    ["$60k-$80k", 60000, 80000, "USD", null],
    ["60 - 80k EUR", 60000, 80000, "EUR", null],
    ["45,5k € - 50k €", 45500, 50000, "EUR", null],
    ["45.000 a 55.000 € brutto al año", 45000, 55000, "EUR", "annual"],
    ["50.000 bis 60.000 EUR pro Jahr", 50000, 60000, "EUR", "annual"],
    ["USD 30 to 40 per hour", 30, 40, "USD", "hourly"],
  ])("parses %j", (text, minAmount, maxAmount, currency, payInterval) => {
    expect(extractSalaryRanges(text)).toEqual([
      { minAmount, maxAmount, currency, payInterval },
    ]);
  });

  it("never reads bare years as salaries", () => {
    expect(
      extractSalaryRanges("Founded 2019, roadmap 2024 - 2025, since 2019."),
    ).toEqual([]);
    expect(extractSalaryRanges("In 2024 - €50k bonus")).toEqual([
      {
        minAmount: 50000,
        maxAmount: 50000,
        currency: "EUR",
        payInterval: null,
      },
    ]);
  });
});

describe("extractPeopleCandidates", () => {
  it.each([
    ["Tamay Gündüz - CEO and Founder", "Tamay Gündüz", "CEO and Founder"],
    ["José García, Head of Product", "José García", "Head of Product"],
    [
      "Anna Schmidt - Head of Engineering",
      "Anna Schmidt",
      "Head of Engineering",
    ],
    ["Anne-Marie O'Neil | VP Sales", "Anne-Marie O'Neil", "VP Sales"],
    ["John Smith - Hiring Manager", "John Smith", "Hiring Manager"],
    ["Our CTO Jane Doe joined in May", "Jane Doe", "CTO"],
    [
      "Chief Technology Officer Anna Maria Schmidt joined",
      "Anna Maria Schmidt",
      "Chief Technology Officer",
    ],
  ])("extracts the person from %j", (text, fullName, title) => {
    expect(extractPeopleCandidates(text)).toEqual([{ fullName, title }]);
  });

  it.each([
    "Our Product - built by the engineering team",
    "Barcelona Office - Head of Engineering hub",
    "The Team | People and Talent",
    "We are leading the market - headquarters in Berlin",
  ])("does not invent a person from %j", (text) => {
    expect(extractPeopleCandidates(text)).toEqual([]);
  });
});
