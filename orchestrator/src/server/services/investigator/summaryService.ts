import { notFound, unprocessableEntity, upstreamError } from "@infra/errors";
import { logger } from "@infra/logger";
import { sanitizeError, sanitizeUnknown } from "@infra/sanitize";
import * as dossierRepo from "@server/repositories/investigatorDossierRepository";
import * as peopleRepo from "@server/repositories/investigatorPeopleRepository";
import * as sourceRepo from "@server/repositories/investigatorSourceRepository";
import * as summaryRepo from "@server/repositories/investigatorSummaryRepository";
import * as settingsRepo from "@server/repositories/settings";
import {
  createConfiguredLlmService,
  resolveLlmModel,
} from "@server/services/modelSelection";
import {
  DEFAULT_INVESTIGATOR_SUMMARY_EXCERPT_MAX_CHARS,
  DEFAULT_INVESTIGATOR_SUMMARY_SOURCE_LIMIT,
  DEFAULT_INVESTIGATOR_SUMMARY_SYSTEM_PROMPT,
  settingsRegistry,
} from "@shared/settings-registry";
import type {
  InvestigatorPerson,
  InvestigatorSource,
  InvestigatorSummary,
  SummaryReviewState,
  SummaryType,
} from "@shared/types";
import { PersonType } from "@shared/types";
import type { JsonSchemaDefinition, LlmResponse } from "../llm/types";
import { writeEvent } from "./timelineService";

const log = logger.child({ service: "summaryService" });

const SUMMARY_TITLE: Record<SummaryType, string> = {
  company_brief: "Company Brief",
  people_brief: "People Brief",
  interview_angles: "Interview Angles",
};

interface LlmSummaryResponse {
  summary: string;
  facts: string[];
  hypotheses: string[];
}

type InvestigatorSummarySettings = {
  excerptMaxChars: number;
  sourceLimit: number;
  systemPromptTemplate: string;
};

const SUMMARY_SCHEMA: JsonSchemaDefinition = {
  name: "investigator_summary",
  schema: {
    type: "object",
    properties: {
      summary: { type: "string", description: "Detailed markdown analysis" },
      facts: {
        type: "array",
        items: { type: "string" },
        description: "Verifiable factual claims",
      },
      hypotheses: {
        type: "array",
        items: { type: "string" },
        description: "Plausible inferences not stated directly in the sources",
      },
    },
    required: ["summary", "facts", "hypotheses"],
    additionalProperties: false,
  },
};

const DEFAULT_SUMMARY_SETTINGS: InvestigatorSummarySettings = {
  excerptMaxChars: DEFAULT_INVESTIGATOR_SUMMARY_EXCERPT_MAX_CHARS,
  sourceLimit: DEFAULT_INVESTIGATOR_SUMMARY_SOURCE_LIMIT,
  systemPromptTemplate: DEFAULT_INVESTIGATOR_SUMMARY_SYSTEM_PROMPT,
};

async function loadInvestigatorSummarySettings(): Promise<InvestigatorSummarySettings> {
  const [rawSystemPromptTemplate, rawSourceLimit, rawExcerptMaxChars] =
    await Promise.all([
      settingsRepo.getSetting("investigatorSummarySystemPromptTemplate"),
      settingsRepo.getSetting("investigatorSummarySourceLimit"),
      settingsRepo.getSetting("investigatorSummaryExcerptMaxChars"),
    ]);

  return {
    systemPromptTemplate:
      settingsRegistry.investigatorSummarySystemPromptTemplate.parse(
        rawSystemPromptTemplate ?? undefined,
      ) ?? DEFAULT_SUMMARY_SETTINGS.systemPromptTemplate,
    sourceLimit:
      settingsRegistry.investigatorSummarySourceLimit.parse(
        rawSourceLimit ?? undefined,
      ) ?? DEFAULT_SUMMARY_SETTINGS.sourceLimit,
    excerptMaxChars:
      settingsRegistry.investigatorSummaryExcerptMaxChars.parse(
        rawExcerptMaxChars ?? undefined,
      ) ?? DEFAULT_SUMMARY_SETTINGS.excerptMaxChars,
  };
}

export function buildSummaryPrompt(
  companyName: string,
  companyUrl: string | null,
  sources: InvestigatorSource[],
  summaryType: SummaryType,
  options: Pick<
    InvestigatorSummarySettings,
    "excerptMaxChars" | "sourceLimit"
  > = DEFAULT_SUMMARY_SETTINGS,
  researchQuestion?: string | null,
  context?: { people?: InvestigatorPerson[] },
): string {
  const typeName = summaryType.replace(/_/g, " ");
  const { sourceLimit, excerptMaxChars } = options;
  const header = `Generate a ${typeName} for ${companyName}${companyUrl ? ` (${companyUrl})` : ""}.`;
  const questionSection = researchQuestion
    ? `\n\n## Driving Research Question\n${researchQuestion}\n\nPrioritise answering this question in your analysis while still covering the general ${typeName}.`
    : "";
  const excerpts = sources
    .slice(0, sourceLimit)
    .map(
      (s, i) =>
        `[${i + 1}] (${s.reviewState}) ${s.title}: ${s.capturedExcerpt.slice(0, excerptMaxChars)}`,
    )
    .join("\n\n");
  const peopleSection = context?.people
    ? `\n\n## People\n${
        context.people
          .map(
            (p) =>
              `- ${p.fullName}${p.title ? `, ${p.title}` : ""} (${p.personType.replace(/_/g, " ")})`,
          )
          .join("\n") || "No people recorded."
      }`
    : "";

  return `${header}${questionSection}${peopleSection}\n\n## Sources\n${excerpts || "No sources available."}`;
}

// Sources the run can vouch for without a human: the company's own site,
// the user's linked jobs and their own notes.
const FIRST_PARTY_SOURCE_TYPES = new Set<InvestigatorSource["sourceType"]>([
  "company_site",
  "job_metadata",
  "manual_note",
]);

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Reviewed sources, plus unreviewed ones that are first-party (high confidence). */
export function isSummarySource(
  source: InvestigatorSource,
  companyUrl: string | null,
): boolean {
  if (
    source.reviewState === "verified" ||
    source.reviewState === "low_confidence"
  ) {
    return true;
  }
  if (source.reviewState !== "unreviewed") return false;
  if (FIRST_PARTY_SOURCE_TYPES.has(source.sourceType)) return true;
  const companyHost = hostOf(companyUrl);
  const host = source.sourceHost?.toLowerCase().replace(/^www\./, "");
  return (
    !!companyHost &&
    !!host &&
    (host === companyHost || host.endsWith(`.${companyHost}`))
  );
}

export async function hasSummarySources(dossierId: string): Promise<boolean> {
  const dossier = await dossierRepo.findById(dossierId);
  if (!dossier) return false;
  const sources = await sourceRepo.findByDossier(dossierId);
  return sources.some((s) => isSummarySource(s, dossier.companyUrl));
}

export async function regenerateSummary(
  dossierId: string,
  summaryType: SummaryType,
  runId?: string | null,
  researchQuestion?: string | null,
): Promise<InvestigatorSummary> {
  const dossier = await dossierRepo.findById(dossierId);
  if (!dossier) throw notFound("Dossier not found");

  const allSources = await sourceRepo.findByDossier(dossierId);
  // Reviewed first, so unreviewed company pages can't push them past the source limit.
  const sources = allSources
    .filter((s) => isSummarySource(s, dossier.companyUrl))
    .sort(
      (a, b) =>
        Number(a.reviewState === "unreviewed") -
        Number(b.reviewState === "unreviewed"),
    );
  if (sources.length === 0) {
    throw unprocessableEntity(
      "No usable sources yet. Mark at least one source Verified or Low confidence before generating a summary.",
    );
  }
  const summarySettings = await loadInvestigatorSummarySettings();
  // Company briefs don't need names; keep person data out of that prompt.
  // Others get at most 50 people, recruiters and hiring managers first
  // (PersonType's declared order), so a big dossier can't flood the prompt.
  const personRank = Object.values(PersonType);
  const people =
    summaryType === "company_brief"
      ? undefined
      : (await peopleRepo.findByDossier(dossierId))
          .sort(
            (a, b) =>
              personRank.indexOf(a.personType) -
              personRank.indexOf(b.personType),
          )
          .slice(0, 50);

  const prompt = buildSummaryPrompt(
    dossier.companyName,
    dossier.companyUrl,
    sources,
    summaryType,
    summarySettings,
    researchQuestion,
    { people },
  );

  // No row on failure, so the previous summary stays the latest.
  const failed = (reason: unknown) => {
    log.warn("Investigator summary generation failed", {
      dossierId,
      summaryType,
      runId: runId ?? null,
      reason: sanitizeUnknown(
        reason instanceof Error ? sanitizeError(reason) : reason,
      ),
    });
    return upstreamError("Summary generation failed");
  };
  let result: LlmResponse<LlmSummaryResponse>;
  try {
    const [model, llm] = await Promise.all([
      resolveLlmModel("default"),
      createConfiguredLlmService("default"),
    ]);

    result = await llm.callJson<LlmSummaryResponse>({
      model,
      messages: [
        { role: "system", content: summarySettings.systemPromptTemplate },
        { role: "user", content: prompt },
      ],
      jsonSchema: SUMMARY_SCHEMA,
      maxRetries: 1,
    });
  } catch (error) {
    throw failed(error);
  }
  if (!result.success || !result.data) {
    throw failed(result.success ? "empty response" : result.error);
  }

  const sanitized = sanitizeUnknown(result.data) as Record<string, unknown>;
  const bodyMarkdown =
    typeof sanitized.summary === "string" ? sanitized.summary : "";
  if (!bodyMarkdown) throw failed("missing summary text");
  const facts = Array.isArray(sanitized.facts) ? sanitized.facts : [];
  const hypotheses = Array.isArray(sanitized.hypotheses)
    ? sanitized.hypotheses
    : [];
  const factsJson = (facts as string[])
    .filter((f) => typeof f === "string")
    .map((f) => ({ statement: f, sourceIds: [] }));
  const hypothesesJson = (hypotheses as string[])
    .filter((h) => typeof h === "string")
    .map((h) => ({ statement: h, sourceIds: [] }));

  const summary = await summaryRepo.create({
    dossierId,
    runId: runId ?? null,
    summaryType,
    title: SUMMARY_TITLE[summaryType],
    bodyMarkdown,
    factsJson,
    hypothesesJson,
  });

  await writeEvent(
    dossierId,
    "summary_saved",
    { summaryId: summary.id },
    { runId: runId ?? null, occurredAt: Math.floor(Date.now() / 1000) },
  );

  return summary;
}

export async function editSummary(
  summaryId: string,
  data: { bodyMarkdown?: string; reviewState?: SummaryReviewState },
): Promise<InvestigatorSummary> {
  const existing = await summaryRepo.findById(summaryId);
  if (!existing) throw notFound("Summary not found");

  const updated = await summaryRepo.update(summaryId, {
    ...data,
    version: existing.version + 1,
  });
  if (!updated) throw notFound("Summary not found after update");

  await writeEvent(
    existing.dossierId,
    "summary_saved",
    { summaryId, editedByUser: true },
    { runId: null, occurredAt: Math.floor(Date.now() / 1000) },
  );

  return updated;
}

export async function listSummaries(
  dossierId: string,
): Promise<InvestigatorSummary[]> {
  const dossier = await dossierRepo.findById(dossierId);
  if (!dossier) throw notFound("Dossier not found");
  return summaryRepo.findByDossier(dossierId);
}

export async function getSummaryById(
  summaryId: string,
  dossierId: string,
): Promise<InvestigatorSummary | null> {
  const s = await summaryRepo.findById(summaryId);
  if (!s || s.dossierId !== dossierId) return null;
  return s;
}
