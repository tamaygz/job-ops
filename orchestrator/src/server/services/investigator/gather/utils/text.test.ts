import { describe, expect, it } from "vitest";
import {
  extractPeopleCandidates,
  extractSalaryRanges,
  inferPayInterval,
} from "./text";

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
    ["3.500,00 € brutto/Monat", 3500, 3500, "EUR", "monthly"],
    ["4.166,67 € monatlich", 4166.67, 4166.67, "EUR", "monthly"],
    ["1.234,56 €", 1234.56, 1234.56, "EUR", null],
    ["€ 55.000,00 - 65.000,00 brutto/Jahr", 55000, 65000, "EUR", "annual"],
    ["$95,000.00 - $120,000.00 per year", 95000, 120000, "USD", "annual"],
    ["$95,000.00 per year", 95000, 95000, "USD", "annual"],
    ["$45.50 per hour", 45.5, 45.5, "USD", "hourly"],
    ["$30/hr", 30, 30, "USD", "hourly"],
    ["€30 pro Stunde", 30, 30, "EUR", "hourly"],
    ["$5,000 per month", 5000, 5000, "USD", "monthly"],
    ["60.000 € p.a.", 60000, 60000, "EUR", "annual"],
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

  it.each([
    "We raised $1.5M in seed funding",
    "Backed by €2 billion in assets and $150M ARR",
    "Get a $5 gift card for referrals",
  ])("does not read funding or prices as salary in %j", (text) => {
    expect(extractSalaryRanges(text)).toEqual([]);
  });

  it("does not pair amounts in different currencies", () => {
    expect(extractSalaryRanges("$90k - €100k")).toEqual([
      {
        minAmount: 90000,
        maxAmount: 90000,
        currency: "USD",
        payInterval: null,
      },
      {
        minAmount: 100000,
        maxAmount: 100000,
        currency: "EUR",
        payInterval: null,
      },
    ]);
  });
});

describe("inferPayInterval", () => {
  it.each([
    ["40 Stunden/Woche", null],
    ["6 Monate Probezeit", null],
    ["40 hours per week", null],
    ["pro Stunde", "hourly"],
    ["$30/hr", "hourly"],
    ["monatlich", "monthly"],
    ["per month", "monthly"],
  ])("reads %j as %j", (text, interval) => {
    expect(inferPayInterval(text)).toBe(interval);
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
    [
      "Chief Marketing Officer: Bob Jones",
      "Bob Jones",
      "Chief Marketing Officer",
    ],
    ["Meet Anna Smith, our Head of Talent", "Anna Smith", "our Head of Talent"],
    ["Contact Jane Doe - Recruiter", "Jane Doe", "Recruiter"],
    ["Max Weber - Engineering Manager", "Max Weber", "Engineering Manager"],
    ["Lea Roth | VP Product", "Lea Roth", "VP Product"],
    ["Sam Lee - Head of People", "Sam Lee", "Head of People"],
    [
      "Kim Park - Talent Acquisition Partner",
      "Kim Park",
      "Talent Acquisition Partner",
    ],
  ])("extracts the person from %j", (text, fullName, title) => {
    expect(extractPeopleCandidates(text)).toEqual([{ fullName, title }]);
  });

  it.each([
    "Our Product - built by the engineering team",
    "Barcelona Office - Head of Engineering hub",
    "The Team | People and Talent",
    "We are leading the market - headquarters in Berlin",
    "Read More - Product",
    "Open Positions - Engineering",
    "San Francisco - Engineering Hub",
    "New York | Product Team",
    "Customer Success - People Ops",
    "Privacy Policy | Talent Network",
    "Meet Our Team - Head of Engineering",
  ])("does not invent a person from %j", (text) => {
    expect(extractPeopleCandidates(text)).toEqual([]);
  });

  it("reads a name line followed by a title line as a team card", () => {
    expect(
      extractPeopleCandidates(
        "Our Leadership\nAnna Schmidt\n\nHead of Engineering\nBob Jones\nCTO",
      ),
    ).toEqual([
      { fullName: "Anna Schmidt", title: "Head of Engineering" },
      { fullName: "Bob Jones", title: "CTO" },
    ]);
  });

  it.each([
    "Our Leadership\nHead of Engineering",
    "Meet Anna\nChief Executive Officer",
    "Leadership Team\nCTO",
    `Anna Schmidt\nHead of ${"x".repeat(80)}`,
  ])("does not read %j as a team card", (text) => {
    expect(extractPeopleCandidates(text)).toEqual([]);
  });

  it.each([
    [
      "Impressum\nGeschäftsführer: Max Mustermann\nHRB 12345",
      [{ fullName: "Max Mustermann", title: "Geschäftsführer" }],
    ],
    [
      "Geschäftsführung: Anna Schmidt, Bob Jones und Eva Maria Klein",
      [
        { fullName: "Anna Schmidt", title: "Geschäftsführer" },
        { fullName: "Bob Jones", title: "Geschäftsführer" },
        { fullName: "Eva Maria Klein", title: "Geschäftsführer" },
      ],
    ],
    [
      "Vertreten durch:\nJörg Müller\nSitz der Gesellschaft: Berlin",
      [{ fullName: "Jörg Müller", title: "Geschäftsführer" }],
    ],
    [
      "Managing Directors: Jane Doe & John Smith",
      [
        { fullName: "Jane Doe", title: "Managing Director" },
        { fullName: "John Smith", title: "Managing Director" },
      ],
    ],
    ["Geschäftsführer: die Gesellschafterversammlung", []],
  ])("reads imprint managing directors from %j", (text, people) => {
    expect(extractPeopleCandidates(text)).toEqual(people);
  });

  it("stays fast on adversarial title text", () => {
    const text = "Chief Aa ".repeat(200_000 / 9);
    const start = performance.now();
    extractPeopleCandidates(text);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
