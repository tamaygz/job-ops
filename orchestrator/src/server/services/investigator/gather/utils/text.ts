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
  // Not bare "talent", "engineering", "product" or "people": as department
  // words they turn nav links ("Open Positions - Engineering") into people.
  "talent acquisition",
  "geschäftsführer",
] as const;

// One capitalised name word, allowing "O'Neil" and "Anne-Marie"; no `i` flag so
// lowercase words ("of", "and") can never be read as names.
const NAME_WORD = String.raw`(?:\p{Lu}['’])?\p{Lu}\p{Ll}+(?:-\p{Lu}\p{Ll}+)?`;
const NAME = String.raw`${NAME_WORD}(?:[^\S\r\n]+${NAME_WORD}){1,2}`;

const NAME_TITLE_REGEX = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(${NAME})\s*(?:-|,|–|—|\(|\|)\s*([^\n\r]{3,80})`,
  "gu",
);

// A whole line that is only a name, as on team cards ("Anna Schmidt" then
// "Head of Engineering" on the next line).
const NAME_LINE_REGEX = new RegExp(String.raw`^${NAME}$`, "u");
const MAX_CARD_TITLE_CHARS = 80;

// Legal notice (Impressum) lines: "Geschäftsführer: Max Mustermann",
// "Geschäftsführung: A, B und C", "Vertreten durch: ...", "Managing Director: ...".
// Names may follow on the next line; the list is split in code to stay linear.
const IMPRINT_REGEX =
  /\b(Geschäftsführer(?:in)?|Geschäftsführung|Vertreten durch|Managing Directors?)\s*:\s*(\S[^\n]{0,200})/gu;
const IMPRINT_NAME_SEPARATOR = /,|;|&|\bund\b|\band\b/u;
const NAME_AT_START_REGEX = new RegExp(
  String.raw`^${NAME}(?![\p{L}\p{N}])`,
  "u",
);

const TITLE_PREFIX_REGEX = new RegExp(
  String.raw`\b(CEO|CTO|CFO|COO|Chief(?:\s+\p{Lu}\p{Ll}+){0,4}?\s+Officer|Chief of Staff|Founder|Co-Founder|President|VP|Vice President|Director|Head|Manager|Recruiter|Hiring Manager)[:,]?\s+(${NAME})(?![\p{L}\p{N}])`,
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

  const add = (rawName: string, rawTitle: string) => {
    const fullName = cleanPersonName(rawName);
    const title = rawTitle.trim();
    if (!fullName || !title) return;
    if (!looksLikePersonTitle(title)) return;

    const key = `${fullName.toLowerCase()}|${title.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ fullName, title });
  };

  for (const match of text.matchAll(NAME_TITLE_REGEX)) {
    add(match[1] ?? "", match[2] ?? "");
  }

  for (const match of text.matchAll(TITLE_PREFIX_REGEX)) {
    add(match[2] ?? "", match[1] ?? "");
  }

  for (const match of text.matchAll(IMPRINT_REGEX)) {
    const title = match[1].startsWith("Managing")
      ? "Managing Director"
      : "Geschäftsführer";
    for (const part of match[2].split(IMPRINT_NAME_SEPARATOR)) {
      const name = part.trim().match(NAME_AT_START_REGEX)?.[0];
      if (name) add(name, title);
    }
  }

  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  for (let i = 0; i < lines.length - 1; i += 1) {
    const title = lines[i + 1];
    if (title.length > MAX_CARD_TITLE_CHARS) continue;
    if (NAME_LINE_REGEX.test(lines[i])) add(lines[i], title);
  }

  return candidates;
}

function looksLikePersonTitle(title: string): boolean {
  return TITLE_KEYWORD_REGEX.test(title);
}

// Strips leading heading words ("Meet Anna Smith" -> "Anna Smith"), then
// rejects "Our Product", "Barcelona Office", "Head Engineering" and the like:
// a name has 2+ words and never contains a title keyword or a heading word.
function cleanPersonName(raw: string): string | null {
  const words = raw.trim().split(/\s+/);
  while (words.length > 0 && NON_NAME_WORDS.has(words[0].toLowerCase())) {
    words.shift();
  }
  const fullName = words.join(" ");
  if (words.length < 2 || looksLikePersonTitle(fullName)) return null;
  if (words.some((word) => NON_NAME_WORDS.has(word.toLowerCase()))) return null;
  return fullName;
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
    lower.includes("geschäftsführ") ||
    lower.includes("head")
  ) {
    return "executive";
  }
  return "employee";
}

const CURRENCY = String.raw`[$€£]|\b(?:USD|EUR|GBP)`;
// Thousands-grouped with optional decimals ("45.000", "3.500,00", "50,000.00",
// "60 000") or plain/decimal ("60", "45,5").
const AMOUNT = String.raw`\d{1,3}(?:[., ]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d{1,2})?`;
// Funding and valuations ("$1.5M", "€2 billion"), never salaries; the digit
// guard stops backtracking to a shorter amount ("$1" out of "$1.5M").
const NOT_SALARY_SUFFIX = String.raw`(?![.,]?\d| ?(?:M|mn|million|billion|bn|B)\b)`;
// Currency may sit before or after the number; a trailing currency is not
// taken when it is really the prefix of the next number.
const MONEY_REGEX = new RegExp(
  String.raw`(?:(${CURRENCY}) ?)?(${AMOUNT})${NOT_SALARY_SUFFIX}(?: ?([kK])\b)?(?: ?(${CURRENCY})(?! ?\d))?`,
  "g",
);
const RANGE_GAP_REGEX = /^ ?(?:-|–|—|to|bis|a) ?$/;
const PERIOD_TAIL_REGEX =
  /^[ /]*(?:(?:brutto|bruto|gross)[ /]*)?(?:(?:per|a|an|al|por|pro|im)\s)?(?:p\.a\.|\p{L}+)/iu;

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
      RANGE_GAP_REGEX.test(normalized.slice(first.end, second.start)) &&
      // "$100k - €90k" are two figures, not one range.
      !(first.currency && second.currency && first.currency !== second.currency)
    ) {
      const currency = first.currency ?? second.currency;
      const max = withK(second.value, second.hasK);
      // "60 - 80k": the k on the upper bound applies to a bare lower bound.
      const min = withK(
        first.value,
        first.hasK || (second.hasK && first.value < 1000),
      );
      // A currency is required, and a lopsided pair ("2024 - €50k") is not a range.
      if (currency && min <= max && max <= min * 10) {
        ranges.push({
          currency,
          minAmount: min,
          maxAmount: max,
          payInterval: periodAfter(second.end),
        });
        i += 1;
        continue;
      }
    }

    // Bare numbers (years, counts) are never salaries without a currency.
    if (!first.currency) continue;
    const amount = withK(first.value, first.hasK);
    const payInterval = periodAfter(first.end);
    // A lone single-digit amount with no period ("$5 gift card") is a price.
    if (amount < 10 && !payInterval) continue;
    ranges.push({
      currency: first.currency,
      minAmount: amount,
      maxAmount: amount,
      payInterval,
    });
  }

  return ranges;
}

// Rounds only after "k" scaling, so "$45.50 per hour" keeps its cents.
function withK(value: number, hasK: boolean): number {
  return hasK ? Math.round(value * 1000) : value;
}

function parseMoney(rawNumber: string): number | null {
  // Grouped digits are thousands ("45.000" = 45000) and a 1-2 digit tail after
  // them is the decimal part ("3.500,00"); otherwise "," is a decimal mark.
  const grouped = rawNumber.match(
    /^(\d{1,3}(?:[., ]\d{3})+)(?:[.,](\d{1,2}))?$/,
  );
  const normalized = grouped
    ? `${grouped[1].replace(/\D/g, "")}.${grouped[2] ?? "0"}`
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
  // Whole words only: "40 Stunden/Woche" and "6 Monate Probezeit" are not pay periods.
  if (/\bhour(?:ly)?\b|\/ ?hr\b|\bhora\b|\bstunde\b|stündlich/.test(lower)) {
    return "hourly";
  }
  if (/\bmonth(?:ly)?\b|\bmes\b|\bmonat\b|monatlich/.test(lower)) {
    return "monthly";
  }
  if (/year|annu|\banual\b|\baño\b|\bjahr|jährlich|\bp\.a\./.test(lower)) {
    return "annual";
  }
  return null;
}
