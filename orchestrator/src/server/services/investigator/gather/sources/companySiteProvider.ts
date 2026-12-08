import { logger } from "@infra/logger";
import { sanitizeError } from "@infra/sanitize";
import * as sourceService from "@server/services/investigator/sourceService";
import * as timelineService from "@server/services/investigator/timelineService";
import {
  buildCompanySiteCandidateUrls,
  extractNormalizedHostname,
} from "@server/services/investigator/urlUtils";
import { isLocalOrPrivateHostname } from "@server/services/tracer-links";
import type { InvestigatorProvider } from "../types";
import { fetchPageText, isBlockedHost, type PageLink } from "../utils/html";
import { truncateText } from "../utils/text";

const log = logger.child({ source: "companySiteProvider" });

// Team pages are long; the summary prompt applies its own excerpt limit.
const MAX_EXCERPT_CHARS = 20_000;
const MIN_TEXT_CHARS = 200;
const FETCH_CONCURRENCY = 4;
const MAX_DISCOVERED_LINKS = 6;

const PATHS = [
  "",
  "/about",
  "/about-us",
  "/company",
  "/team",
  "/our-team",
  "/about/team",
  "/about-us/team",
  "/people",
  "/leadership",
  "/management",
  "/careers",
  "/jobs",
  "/contact",
  // DE/AT legal notice: names the managing directors.
  "/impressum",
  "/imprint",
] as const;

// Pages whose links are followed for people pages not in PATHS.
const LINK_SOURCE_PATHS = new Set(["/", "/about"]);
const PEOPLE_LINK_REGEX =
  /team|leadership|management|people|about|founders|imprint|impressum|our story/i;

function urlKey(url: string): string {
  const parsed = new URL(url);
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
}

// Same-host (www-insensitive), public links that look like people pages.
export function discoverPeopleLinks(
  links: PageLink[],
  siteUrl: string,
  knownKeys: Set<string>,
  limit: number,
): string[] {
  const siteHost = extractNormalizedHostname(siteUrl);
  const found: string[] = [];
  for (const link of links) {
    if (found.length >= limit) break;
    if (!isPublicHttpUrl(link.url) || isBlockedHost(link.url)) continue;
    if (extractNormalizedHostname(link.url) !== siteHost) continue;
    const path = new URL(link.url).pathname;
    if (!PEOPLE_LINK_REGEX.test(path) && !PEOPLE_LINK_REGEX.test(link.text)) {
      continue;
    }
    const key = urlKey(link.url);
    if (knownKeys.has(key)) continue;
    knownKeys.add(key);
    found.push(link.url);
  }
  return found;
}

function isPublicHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    return !isLocalOrPrivateHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export const companySiteProvider: InvestigatorProvider = {
  id: "company_site",
  displayName: "Company site",
  phase: "sources",
  async run(context) {
    const companyUrl = context.dossier.companyUrl;
    if (!companyUrl) {
      return { status: "skipped", message: "No company URL" };
    }

    if (!isPublicHttpUrl(companyUrl)) {
      return {
        status: "skipped",
        message: "Company URL is not a public HTTP(S) URL",
      };
    }

    if (isBlockedHost(companyUrl)) {
      return { status: "skipped", message: "Company URL blocked" };
    }

    const candidates = buildCompanySiteCandidateUrls(companyUrl, PATHS);
    if (candidates.length === 0) {
      return {
        status: "skipped",
        message: "Company URL is not a valid HTTP(S) URL",
      };
    }

    let created = 0;

    const fetchPage = async (url: string) => {
      const content = await fetchPageText(url).catch(() => null);

      await timelineService
        .writeEvent(
          context.dossierId,
          "url_fetched",
          {
            url,
            hasContent:
              content != null && content.text.length >= MIN_TEXT_CHARS,
          },
          { runId: context.runId },
        )
        .catch((err: unknown) => {
          log.warn("Failed to record url_fetched timeline event", {
            dossierId: context.dossierId,
            url,
            error: sanitizeError(
              err instanceof Error ? err : new Error(String(err)),
            ),
          });
        });

      return content && content.text.length >= MIN_TEXT_CHARS ? content : null;
    };

    const queue = candidates.filter(
      (url) => isPublicHttpUrl(url) && !isBlockedHost(url),
    );
    const knownKeys = new Set(queue.map(urlKey));
    let discovered = 0;

    while (queue.length > 0) {
      const batch = queue.splice(0, FETCH_CONCURRENCY);
      const pages = await Promise.all(batch.map(fetchPage));

      // Saved one by one: saveSource dedupes by content hash, which races
      // when sites serve the same page for many paths.
      for (const [index, url] of batch.entries()) {
        const content = pages[index];
        if (!content) continue;

        const title = content.title || context.dossier.companyName;
        const excerpt = truncateText(
          [content.description, content.text].filter(Boolean).join("\n\n"),
          MAX_EXCERPT_CHARS,
        );

        const result = await sourceService.saveSource(context.dossierId, {
          runId: context.runId,
          sourceType: "company_site",
          title,
          url,
          capturedExcerpt: excerpt,
          retrievedAt: Math.floor(Date.now() / 1000),
        });

        if (!result.deduplicated) created += 1;

        if (LINK_SOURCE_PATHS.has(new URL(url).pathname)) {
          const extra = discoverPeopleLinks(
            content.links,
            companyUrl,
            knownKeys,
            MAX_DISCOVERED_LINKS - discovered,
          );
          discovered += extra.length;
          queue.push(...extra);
        }
      }
    }

    return {
      status: "success",
      createdCount: created,
      message: `Saved ${created} company site sources`,
    };
  },
};
