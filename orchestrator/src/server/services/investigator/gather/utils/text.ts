import type { PayInterval, PersonType } from "@shared/types";

export type PersonCandidate = {
  fullName: string;
  title: string;
};

export type SalaryRange = {
  minAmount: number | null;
  maxAmount: number | null;
  currency: string | null;
  payInterval: PayInterval | null;
};

const TITLE_KEYWORDS = [
  "ceo",
  "cto",
  "cfo",
  "coo",
  "chief",
  "founder",
  "co-founder",
  "president",
  "vp",
  "vice president",
  "director",
  "head",
  "lead",
  "manager",
  "hiring",
  "recruiter",
  "talent",
  "engineering",
  "product",
  "people",
] as const;

// One capitalised name word, allowing "O'Neil" and "Anne-Marie"; no `i` flag so
// lowercase words ("of", "and") can never be read as names.
const NAME_WORD = String.raw`(?:\p{Lu}['’])?\p{Lu}\p{Ll}+(?:-\p{Lu}\p{Ll}+)?`;
const NAME = String.raw`${NAME_WORD}(?:[^\S\r\n]+${NAME_WORD}){1,2}`;

const NAME_TITLE_REGEX = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(${NAME})\s*(?:-|,|–|—|\(|\|)\s*([^\n\r]{3,80})`,
  "gu",
);

const TITLE_PREFIX_REGEX = new RegExp(
  String.raw`\b(CEO|CTO|CFO|COO|Chief(?:\s+\p{Lu}\p{Ll}+)*?\s+Officer|Chief of Staff|Founder|Co-Founder|President|VP|Vice President|Director|Head|Manager|Recruiter|Talent|Hiring Manager)\s+(${NAME})(?![\p{L}\p{N}])`,
  "gu",
);

const TITLE_KEYWORD_REGEX = new RegExp(
  `\\b(?:${TITLE_KEYWORDS.join("|")})\\b`,
  "i",
);

// Capitalised words that start headings/phrases rather than names.
const NON_NAME_WORDS = new Set([
  "our",
  "the",
  "your",
  "we",
  "about",
  "meet",
  "join",
  "contact",
  "office",
  "team",
]);

export function truncateText(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return value.slice(0, maxChars).trimEnd();
}

export function normalizeWhitespace(value: string): string {
  return value
    .replace(/[\t ]+/g, " ")
    .replace(/\s+\n/g, "\n")
    .trim();
}

export function extractPeopleCandidates(text: string): PersonCandidate[] {
  const candidates: PersonCandidate[] = [];
  const seen = new Set<string>();

  for (const match of text.matchAll(NAME_TITLE_REGEX)) {
    const fullName = match[1]?.trim() ?? "";
    const title = match[2]?.trim() ?? "";
    if (!fullName || !title) continue;
    if (!looksLikePersonName(fullName)) continue;
    if (!looksLikePersonTitle(title)) continue;

    const key = `${fullName.toLowerCase()}|${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ fullName, title });
  }

  for (const match of text.matchAll(TITLE_PREFIX_REGEX)) {
    const title = match[1]?.trim() ?? "";
    const fullName = match[2]?.trim() ?? "";
    if (!fullName || !title) continue;
    if (!looksLikePersonName(fullName)) continue;
    if (!looksLikePersonTitle(title)) continue;

    const key = `${fullName.toLowerCase()}|${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ fullName, title });
  }

  return candidates;
}

function looksLikePersonTitle(title: string): boolean {
  return TITLE_KEYWORD_REGEX.test(title);
}

// Rejects "Our Product", "Barcelona Office", "Head Engineering" and the like:
// a name never contains a title keyword or a heading word.
function looksLikePersonName(fullName: string): boolean {
  if (looksLikePersonTitle(fullName)) return false;
  return !fullName
    .split(/\s+/)
    .some((word) => NON_NAME_WORDS.has(word.toLowerCase()));
}

export function inferPersonType(title: string): PersonType {
  const lower = title.toLowerCase();
  if (lower.includes("founder")) return "founder";
  if (lower.includes("recruit") || lower.includes("talent")) {
    return "recruiter";
  }
  if (lower.includes("hiring manager") || lower.includes("hiring")) {
    return "hiring_manager";
  }
  if (lower.includes("interviewer")) return "interviewer";
  if (
    lower.includes("chief") ||
    lower.includes("ceo") ||
    lower.includes("cto") ||
    lower.includes("cfo") ||
    lower.includes("coo") ||
    lower.includes("vp") ||
    lower.includes("director") ||
    lower.includes("head")
  ) {
    return "executive";
  }
  return "employee";
}

const CURRENCY = String.raw`[$€£]|\b(?:USD|EUR|GBP)`;
// Thousands-grouped ("45.000", "50,000", "60 000") or plain/decimal ("60", "45,5").
const AMOUNT = String.raw`\d{1,3}(?:[., ]\d{3})+(?!\d)|\d+(?:[.,]\d{1,2})?`;
// Currency may sit before or after the number; a trailing currency is not
// taken when it is really the prefix of the next number.
const MONEY_REGEX = new RegExp(
  String.raw`(?:(${CURRENCY}) ?)?(${AMOUNT})(?: ?([kK])\b)?(?: ?(${CURRENCY})(?! ?\d))?`,
  "g",
);
const RANGE_GAP_REGEX = /^ ?(?:-|–|—|to|bis|a) ?$/;
const PERIOD_TAIL_REGEX =
  /^[ /]*(?:(?:brutto|bruto|gross)[ /]*)?(?:(?:per|a|an|al|por|pro|im)\s)?\p{L}+/iu;

type MoneyToken = {
  start: number;
  end: number;
  value: number;
  hasK: boolean;
  currency: string | null;
};

export function extractSalaryRanges(text: string): SalaryRange[] {
  const ranges: SalaryRange[] = [];
  const normalized = text.replace(/\s+/g, " ");
  const tokens: MoneyToken[] = [];

  for (const match of normalized.matchAll(MONEY_REGEX)) {
    const value = parseMoney(match[2]);
    if (value === null) continue;
    tokens.push({
      start: match.index,
      end: match.index + match[0].length,
      value,
      hasK: Boolean(match[3]),
      currency: normalizeCurrency(match[1] || match[4]),
    });
  }

  const periodAfter = (end: number) =>
    inferPayInterval(normalized.slice(end).match(PERIOD_TAIL_REGEX)?.[0] ?? "");

  for (let i = 0; i < tokens.length; i += 1) {
    const first = tokens[i];
    const second = tokens[i + 1];

    if (
      second &&
      RANGE_GAP_REGEX.test(normalized.slice(first.end, second.start))
    ) {
      const currency = first.currency ?? second.currency;
      const max = second.hasK ? second.value * 1000 : second.value;
      // "60 - 80k": the k on the upper bound applies to a bare lower bound.
      const min =
        first.hasK || (second.hasK && first.value < 1000)
          ? first.value * 1000
          : first.value;
      // A currency is required, and a lopsided pair ("2024 - €50k") is not a range.
      if (currency && min <= max && max <= min * 10) {
        ranges.push({
          currency,
          minAmount: Math.round(min),
          maxAmount: Math.round(max),
          payInterval: periodAfter(second.end),
        });
        i += 1;
        continue;
      }
    }

    // Bare numbers (years, counts) are never salaries without a currency.
    if (!first.currency) continue;
    const amount = Math.round(first.hasK ? first.value * 1000 : first.value);
    ranges.push({
      currency: first.currency,
      minAmount: amount,
      maxAmount: amount,
      payInterval: periodAfter(first.end),
    });
  }

  return ranges;
}

function parseMoney(rawNumber: string): number | null {
  // Grouped digits are thousands ("45.000" = 45000); otherwise "," is a decimal mark.
  const normalized = /^\d{1,3}(?:[., ]\d{3})+$/.test(rawNumber)
    ? rawNumber.replace(/\D/g, "")
    : rawNumber.replace(",", ".");
  const value = Number.parseFloat(normalized);
  return Number.isFinite(value) ? value : null;
}

function normalizeCurrency(raw?: string | null): string | null {
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (upper.includes("$")) return "USD";
  if (upper.includes("USD")) return "USD";
  if (upper.includes("£") || upper.includes("GBP")) return "GBP";
  if (upper.includes("€") || upper.includes("EUR")) return "EUR";
  return null;
}

export function inferPayInterval(text: string): PayInterval | null {
  const lower = text.toLowerCase();
  if (/hour|\bhora\b|stunde/.test(lower)) return "hourly";
  if (/month|\bmes\b|monat/.test(lower)) return "monthly";
  if (/year|annu|\banual\b|\baño\b|\bjahr|jährlich/.test(lower)) {
    return "annual";
  }
  return null;
}
