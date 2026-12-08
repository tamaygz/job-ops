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
      minAmount: 120,
      maxAmount: 150,
      payInterval: null,
    });
  });

  it("still captures standalone salary amounts", () => {
    const matches = extractSalaryRanges(
      "This role pays $95k per year with bonus.",
    );

    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      currency: "USD",
      minAmount: 95,
      maxAmount: 95,
      payInterval: "annual",
    });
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
