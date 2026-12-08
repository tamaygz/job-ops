import type { InvestigatorSource, InvestigatorStatement } from "@shared/types";

/**
 * Appended to every summary system prompt, including custom ones from
 * Settings, so a custom prompt can change tone but never the grounding.
 */
export const GROUNDING_RULES = `
Grounding rules (always apply, override anything above):
- Use ONLY the numbered sources and the People list in the user message. Do not use prior knowledge about the company, its people, products, funding, figures or history, even if you are confident it is true.
- End every sentence that states a fact with its source numbers, like [2] or [1][3]. Cite only sources that actually state it.
- Copy names, numbers, dates, amounts and URLs exactly as written in the sources. Never estimate, round, convert or complete them.
- If the sources do not cover something the brief would normally include, write "Not covered by the sources." for it instead of filling the gap.
- Opinions or inferences go only in "hypotheses", never in "summary" or "facts".

Return a JSON object with exactly these keys:
- "summary": markdown brief following the rules above.
- "facts": array of {"statement", "sources", "quote"}: a factual claim, the source numbers that state it, and a short quote copied word for word from one of those sources that proves it.
- "hypotheses": array of {"statement", "basedOn"}: a plausible inference and the source numbers it is based on.`;

export type EvidenceEntry = {
  index: number;
  source: InvestigatorSource;
  /** Exactly the text the model saw for this source. */
  text: string;
};

export function buildEvidence(
  sources: InvestigatorSource[],
  sourceLimit: number,
  excerptMaxChars: number,
): EvidenceEntry[] {
  return sources.slice(0, sourceLimit).map((source, i) => ({
    index: i + 1,
    source,
    text: `${source.title}${source.url ? ` (${source.url})` : ""}\n${source.capturedExcerpt.slice(0, excerptMaxChars)}`,
  }));
}

export function formatEvidence(entries: EvidenceEntry[]): string {
  return entries
    .map(
      ({ index, source, text }) =>
        `[${index}] (${source.sourceHost ?? source.sourceType}) ${text}`,
    )
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// Detail checks
// ---------------------------------------------------------------------------

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐-―]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

// Capitalised words that are ordinary in briefs and safe without a source.
const GENERIC_WORDS = new Set(
  (
    "the a an and or of for in on at to with by from our their its this that these those " +
    "chief executive officer officers head heads director directors manager managers senior staff lead " +
    "principal vice president founder founders cofounder co-founder board team teams leadership " +
    "engineering engineer engineers product products sales marketing operations finance people hr " +
    "talent recruiting recruiter recruiters hiring security platform payments data design customer " +
    "support company companies group business overview summary key recent news developments " +
    "culture strategy growth market markets risks risk questions question interview angles angle " +
    "brief role roles remote hybrid office offices europe european not covered sources source " +
    "technology technical tech mission values benefits funding revenue employees " +
    // common second halves of hyphenated compounds ("REST-based", "remote-first")
    "based driven first focused led owned related oriented wide scale level facing native ready"
  ).split(" "),
);

function isKnownWord(word: string, words: Set<string>): boolean {
  const known = (w: string) =>
    w.length < 3 || GENERIC_WORDS.has(w) || words.has(w);
  // "REST-based": fine when every part is known.
  return known(word) || word.split("-").every(known);
}

export type UnsupportedDetail = {
  kind: "number" | "link" | "name";
  value: string;
};

function corpusOf(texts: string[]) {
  const text = normalize(texts.join("\n"));
  const words = new Set(text.split(/[^\p{L}\p{N}'-]+/u).filter(Boolean));
  return { text, words };
}

function numberSupported(token: string, corpus: string): boolean {
  const variants = new Set([
    token,
    token.replace(/,/g, ""),
    token.replace(/\./g, ","),
    token.replace(/,/g, "."),
  ]);
  return [...variants].some((v) =>
    new RegExp(`(^|[^\\d])${v.replace(/[.]/g, "\\.")}($|[^\\d])`).test(corpus),
  );
}

/** Specific details in `text` (numbers, links, names) that no evidence contains. */
export function findUnsupportedDetails(
  text: string,
  corpus: { text: string; words: Set<string> },
): UnsupportedDetail[] {
  const found: UnsupportedDetail[] = [];
  const seen = new Set<string>();
  const add = (kind: UnsupportedDetail["kind"], value: string) => {
    if (seen.has(value)) return;
    seen.add(value);
    found.push({ kind, value });
  };

  const withoutCitations = text.replace(/\[\d+\]/g, " ");

  for (const m of withoutCitations.matchAll(
    /https?:\/\/[^\s)\]>"']+|[\w.+-]+@[\w-]+\.[\w.-]+/g,
  )) {
    const value = m[0].replace(/[.,;:]+$/, "");
    const bare = normalize(value)
      .replace(/^https?:\/\/(www\.)?/, "")
      .replace(/\/$/, "");
    if (!corpus.text.includes(bare)) add("link", value);
  }

  const noLinks = withoutCitations.replace(
    /https?:\/\/\S+|[\w.+-]+@[\w-]+\.[\w.-]+/g,
    " ",
  );
  for (const m of noLinks.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const token = m[0];
    const digits = token.replace(/\D/g, "");
    if (digits.length < 2) continue; // "3 offices" etc.: too noisy to check
    if (!numberSupported(normalize(token), corpus.text)) add("number", token);
  }

  for (const line of noLinks.split("\n")) {
    if (/^\s*#/.test(line)) continue; // headings are ours, not claims
    // Bold lead-in labels ("- **Platform Growth**: ...") are headings too.
    const plain = line
      .replace(/^(\s*(?:[-*+]|\d+\.)?\s*)\*\*[^*]+\*\*:?/, "$1")
      .replace(/[*_`>]/g, " ");
    for (const m of plain.matchAll(
      /\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+)+/gu,
    )) {
      const phrase = m[0];
      const n = normalize(phrase);
      if (corpus.text.includes(n)) continue;
      const unknown = n
        .split(" ")
        .map((w) => w.replace(/'s$/, ""))
        .filter((w) => !isKnownWord(w, corpus.words));
      if (unknown.length > 0) add("name", phrase);
    }
  }

  return found;
}

function splitSentences(line: string): string[] {
  // A period followed by a non-space ("1.23.1", "docplanner.com") doesn't end a sentence.
  return (
    line.match(/(?:[^.!?]|[.!?](?=\S))+(?:[.!?]+(?:\s*\[\d+\])*|$)\s*/g) ?? [
      line,
    ]
  );
}

/**
 * Remove every sentence (or list item) of the markdown that contains an
 * unsupported detail. Returns the cleaned text and the removed sentences.
 */
export function removeUnsupported(
  markdown: string,
  corpus: { text: string; words: Set<string> },
): { text: string; removed: string[] } {
  const removed: string[] = [];
  const lines = markdown.split("\n").flatMap((line) => {
    if (/^\s*#/.test(line) || line.trim() === "") return [line];
    const marker = line.match(/^(\s*(?:[-*+]|\d+\.)\s+|\s*>\s*)/)?.[0] ?? "";
    const body = line.slice(marker.length);
    const kept = splitSentences(body).filter((sentence) => {
      if (findUnsupportedDetails(sentence, corpus).length === 0) return true;
      removed.push(sentence.trim());
      return false;
    });
    const rest = kept.join("").trim();
    return rest ? [`${marker}${rest}`] : [];
  });
  return {
    text: lines
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    removed,
  };
}

/** Drop citations to sources that don't exist; return the ones used. */
export function fixCitations(
  markdown: string,
  sourceCount: number,
): { text: string; cited: Set<number> } {
  const cited = new Set<number>();
  const text = markdown.replace(/\[(\d+)\]/g, (whole, n: string) => {
    const i = Number(n);
    if (i >= 1 && i <= sourceCount) {
      cited.add(i);
      return whole;
    }
    return "";
  });
  return { text, cited };
}

export function sourceListMarkdown(
  entries: EvidenceEntry[],
  cited: Set<number>,
): string {
  const lines = entries
    .filter((e) => cited.has(e.index))
    .map(({ index, source }) =>
      source.url
        ? `${index}. [${source.title}](${source.url})`
        : `${index}. ${source.title}`,
    );
  return lines.length ? `\n\n---\n\n**Sources**\n\n${lines.join("\n")}` : "";
}

// ---------------------------------------------------------------------------
// Structured claims
// ---------------------------------------------------------------------------

function validIndices(value: unknown, sourceCount: number): number[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .map((v) => Number(v))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= sourceCount),
    ),
  ];
}

function citationSuffix(indices: number[]): string {
  return indices.length ? ` ${indices.map((i) => `[${i}]`).join("")}` : "";
}

/**
 * Keep a fact only if it cites real sources, its quote appears word for word
 * in one of them, and the statement adds no unsupported detail.
 */
export function verifyFacts(
  raw: unknown,
  entries: EvidenceEntry[],
  corpus: { text: string; words: Set<string> },
): { kept: InvestigatorStatement[]; dropped: number } {
  const items = Array.isArray(raw) ? raw : [];
  const kept: InvestigatorStatement[] = [];
  for (const item of items) {
    const statement =
      typeof item?.statement === "string" ? item.statement.trim() : "";
    const quote =
      typeof item?.quote === "string"
        ? normalize(item.quote).replace(/^["']|["']$/g, "")
        : "";
    const indices = validIndices(item?.sources, entries.length);
    const proven =
      quote.length >= 8 &&
      indices.some((i) => normalize(entries[i - 1].text).includes(quote));
    if (!statement || !proven) continue;
    if (findUnsupportedDetails(statement, corpus).length > 0) continue;
    kept.push({
      statement: `${statement}${citationSuffix(indices)}`,
      sourceIds: indices.map((i) => entries[i - 1].source.id),
    });
  }
  return { kept, dropped: items.length - kept.length };
}

/** Hypotheses may infer, but must point at real sources and invent no details. */
export function verifyHypotheses(
  raw: unknown,
  entries: EvidenceEntry[],
  corpus: { text: string; words: Set<string> },
): InvestigatorStatement[] {
  const items = Array.isArray(raw) ? raw : [];
  const kept: InvestigatorStatement[] = [];
  for (const item of items) {
    const statement =
      typeof item?.statement === "string" ? item.statement.trim() : "";
    const indices = validIndices(item?.basedOn, entries.length);
    if (!statement || indices.length === 0) continue;
    if (findUnsupportedDetails(statement, corpus).length > 0) continue;
    kept.push({
      statement: `${statement}${citationSuffix(indices)}`,
      sourceIds: indices.map((i) => entries[i - 1].source.id),
    });
  }
  return kept;
}

export function buildCorpus(
  entries: EvidenceEntry[],
  extra: Array<string | null | undefined>,
) {
  return corpusOf([
    ...entries.map((e) => e.text),
    ...extra.filter((x): x is string => !!x),
  ]);
}
