import { logger } from "@infra/logger";
import { sanitizeError } from "@infra/sanitize";
import type { InvestigatorGatherContext } from "../types";
import { aiExtractPeopleProvider } from "./aiExtractProvider";
import { sourceTextPeopleProvider } from "./sourceTextProvider";
import { webSearchPeopleProvider } from "./webSearchPeopleProvider";

const log = logger.child({ service: "investigatorPeople" });

// Order matters: search saves sources before the extractors read them, and
// the regex extractor is only a fallback for AI extraction.
const PEOPLE_PROVIDERS = [
  webSearchPeopleProvider,
  aiExtractPeopleProvider,
  sourceTextPeopleProvider,
];
const AI = aiExtractPeopleProvider.id;
const REGEX = sourceTextPeopleProvider.id;

function resolveEnabledProviders(context: InvestigatorGatherContext) {
  const enabled = new Set(
    context.settings.peopleProviders.map((value) => value.toLowerCase()),
  );
  return PEOPLE_PROVIDERS.filter((provider) =>
    enabled.has(provider.id.toLowerCase()),
  );
}

export async function runPeopleProviders(
  context: InvestigatorGatherContext,
): Promise<{ createdCount: number; failures: string[] }> {
  const providers = resolveEnabledProviders(context);
  const failures = new Map<string, string>();
  const succeeded = new Set<string>();
  let createdCount = 0;

  if (providers.length === 0) {
    log.info("No people providers enabled", {
      runId: context.runId,
      dossierId: context.dossierId,
    });
    return { createdCount, failures: [] };
  }

  for (const provider of providers) {
    if (provider.id === REGEX && succeeded.has(AI)) {
      context.reportProgress({
        runId: context.runId,
        dossierId: context.dossierId,
        status: "running",
        phase: "people",
        message: "Regex extraction skipped: AI extraction succeeded",
      });
      continue;
    }
    try {
      const result = await provider.run(context);
      if (result.status === "success") succeeded.add(provider.id);
      if (result.status === "failed") {
        failures.set(provider.id, result.message || provider.id);
      }
      createdCount += result.createdCount ?? 0;

      context.reportProgress({
        runId: context.runId,
        dossierId: context.dossierId,
        status: "running",
        phase: "people",
        message: result.message ?? `${provider.displayName} complete`,
      });
    } catch (error) {
      failures.set(provider.id, provider.id);
      context.reportProgress({
        runId: context.runId,
        dossierId: context.dossierId,
        status: "running",
        phase: "people",
        message: `${provider.displayName} failed`,
      });
      log.warn("People provider failed", {
        runId: context.runId,
        dossierId: context.dossierId,
        provider: provider.id,
        error: sanitizeError(
          error instanceof Error ? error : new Error(String(error)),
        ),
      });
    }
  }

  // An AI failure the regex fallback covered is a warning, not a failure.
  if (failures.has(AI) && succeeded.has(REGEX)) {
    log.warn("AI people extraction failed; used regex fallback", {
      runId: context.runId,
      dossierId: context.dossierId,
    });
    failures.delete(AI);
  }

  return { createdCount, failures: [...failures.values()] };
}
