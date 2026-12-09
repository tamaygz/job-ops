import * as sourceService from "@server/services/investigator/sourceService";
import { runWebSearch } from "@server/services/web-search/service";
import {
  inferSourceType,
  recordSearchQuery,
} from "../sources/webSearchProvider";
import type { InvestigatorProvider } from "../types";
import { truncateText } from "../utils/text";

const MAX_EXCERPT_CHARS = 1200;

export function buildPeopleQueries(companyName: string): string[] {
  const name = companyName.replace(/"/g, "").trim();
  return [
    `site:linkedin.com/in "${name}"`,
    `"${name}" (CEO OR founder OR "managing director" OR CTO OR "head of")`,
    `"${name}" (recruiter OR "talent acquisition" OR "hiring manager")`,
  ];
}

export const webSearchPeopleProvider: InvestigatorProvider = {
  id: "web_search_people",
  displayName: "People web search",
  phase: "people",
  async run(context) {
    let created = 0;
    let failures = 0;

    for (const query of buildPeopleQueries(context.dossier.companyName)) {
      const search = await runWebSearch(query);
      await recordSearchQuery(context, query, search);

      if (search.providersAttempted === 0) {
        return {
          status: "skipped",
          message: search.skipped[0] ?? "No web search providers configured",
        };
      }
      failures += search.failures.length;

      for (const result of search.results) {
        const title = result.title?.trim();
        const snippet = result.snippet?.trim();
        const link = result.url?.trim() || null;
        if (!title || !snippet) continue;

        // Profile result titles carry the name ("Jane Doe - CTO - Acme"), so
        // keep them in the excerpt the extractors read.
        const saved = await sourceService.saveSource(context.dossierId, {
          runId: context.runId,
          sourceType: inferSourceType(link),
          title,
          url: link,
          capturedExcerpt: truncateText(
            `${title}\n${snippet}`,
            MAX_EXCERPT_CHARS,
          ),
          retrievedAt: Math.floor(Date.now() / 1000),
        });
        if (!saved.deduplicated) created += 1;
      }
    }

    const message =
      `Saved ${created} people search results` +
      (failures > 0 ? ` | ${failures} provider error(s)` : "");
    return { status: "success", message };
  },
};
