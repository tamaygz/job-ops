import type {
  ConfidenceLabel,
  InvestigatorSource,
  ReviewState,
  SourceType,
} from "@shared/types";

/** Sources the run can vouch for without checking content. */
const FIRST_PARTY_SOURCE_TYPES = new Set<SourceType>([
  "company_site",
  "job_metadata",
  "manual_note",
]);

const LEGAL_SUFFIXES =
  /\b(gmbh|ag|inc|llc|ltd|limited|plc|corp|corporation|co|sa|sl|s\.?l|s\.?a|bv|nv|se|group|holding|holdings)\b\.?/g;

export type SourceScore = {
  reviewState: ReviewState;
  confidence: ConfidenceLabel;
  confidenceReason: string;
};

export type ScoreInput = {
  sourceType: SourceType;
  sourceHost: string | null;
  url: string | null;
  title: string;
  capturedExcerpt: string;
};

export function normalizeHost(host: string | null | undefined): string | null {
  if (!host) return null;
  return (
    host
      .trim()
      .toLowerCase()
      .replace(/^www\./, "") || null
  );
}

export function hostOfUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return normalizeHost(new URL(url).hostname);
  } catch {
    return null;
  }
}

/** True when `host` is the company's own domain or one of its subdomains. */
export function isCompanyHost(
  host: string | null,
  companyUrl: string | null,
): boolean {
  const companyHost = hostOfUrl(companyUrl);
  const h = normalizeHost(host);
  return (
    !!companyHost && !!h && (h === companyHost || h.endsWith(`.${companyHost}`))
  );
}

/** "Docplanner Group S.L." -> "docplanner"; null when too short to match safely. */
export function companyNameKey(companyName: string): string | null {
  const key = companyName
    .toLowerCase()
    .replace(LEGAL_SUFFIXES, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  // Short names ("Bolt", "Ada") collide with ordinary words; never trust them alone.
  return key.length >= 4 ? key : null;
}

function mentionsCompany(text: string, nameKey: string): boolean {
  const haystack = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  return haystack.includes(` ${nameKey} `);
}

function urlNamesCompany(url: string | null, nameKey: string): boolean {
  if (!url) return false;
  let path: string;
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    return false;
  }
  const compact = nameKey.replace(/ /g, "");
  const dashed = nameKey.replace(/ /g, "-");
  return path
    .split(/[/?#]/)
    .some((segment) => segment === compact || segment === dashed);
}

/**
 * Decide automatically whether a source is about the dossier's company.
 * high/medium are accepted (verified); low needs a human.
 * `hostDecisions` holds the user's earlier decisions per third-party host.
 */
export function scoreSource(
  source: ScoreInput,
  dossier: { companyName: string; companyUrl: string | null },
  hostDecisions: Map<string, ReviewState> = new Map(),
): SourceScore {
  const host = normalizeHost(source.sourceHost) ?? hostOfUrl(source.url);

  if (host && !isCompanyHost(host, dossier.companyUrl)) {
    const decided = hostDecisions.get(host);
    if (decided) {
      const accepted = decided === "verified" || decided === "low_confidence";
      return {
        reviewState: decided,
        confidence: accepted ? "high" : "low",
        confidenceReason: `Same domain as a source you ${accepted ? "accepted" : "rejected"} (${host})`,
      };
    }
  }

  if (FIRST_PARTY_SOURCE_TYPES.has(source.sourceType)) {
    const reason =
      source.sourceType === "company_site"
        ? "From the company website"
        : source.sourceType === "job_metadata"
          ? "From a linked job posting"
          : "Added by you";
    return {
      reviewState: "verified",
      confidence: "high",
      confidenceReason: reason,
    };
  }

  if (isCompanyHost(host, dossier.companyUrl)) {
    return {
      reviewState: "verified",
      confidence: "high",
      confidenceReason: `On the company domain (${host})`,
    };
  }

  const nameKey = companyNameKey(dossier.companyName);
  if (nameKey && urlNamesCompany(source.url, nameKey)) {
    return {
      reviewState: "verified",
      confidence: "medium",
      confidenceReason: "Page address names the company",
    };
  }
  if (nameKey && mentionsCompany(source.title, nameKey)) {
    return {
      reviewState: "verified",
      confidence: "medium",
      confidenceReason: "Company name in the page title",
    };
  }
  if (nameKey && mentionsCompany(source.capturedExcerpt, nameKey)) {
    return {
      reviewState: "verified",
      confidence: "medium",
      confidenceReason: "Company name in the page text",
    };
  }

  return {
    reviewState: "unreviewed",
    confidence: "low",
    confidenceReason: nameKey
      ? "Company name not found on the page"
      : "Company name too short to match automatically",
  };
}

/** Sources that may feed summaries, people and salary extraction. */
export function isAcceptedSource(
  source: Pick<InvestigatorSource, "reviewState">,
) {
  return (
    source.reviewState === "verified" || source.reviewState === "low_confidence"
  );
}

/** Latest user decision per third-party host, for inheriting onto new sources. */
export function userHostDecisions(
  sources: InvestigatorSource[],
  companyUrl: string | null,
): Map<string, ReviewState> {
  const decisions = new Map<string, ReviewState>();
  const byNewest = [...sources].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
  for (const s of byNewest) {
    const host = normalizeHost(s.sourceHost);
    if (
      s.reviewedBy !== "user" ||
      s.reviewState === "unreviewed" ||
      s.reviewState === "outdated" ||
      !host ||
      isCompanyHost(host, companyUrl) ||
      decisions.has(host)
    ) {
      continue;
    }
    decisions.set(host, s.reviewState);
  }
  return decisions;
}
