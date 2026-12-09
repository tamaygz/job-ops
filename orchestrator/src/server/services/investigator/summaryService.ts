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
import { isAcceptedSource } from "./sourceConfidence";
import {
  buildCorpus,
  buildEvidence,
  fixCitations,
  formatEvidence,
  GROUNDING_RULES,
  removeUnsupported,
  sourceListMarkdown,
  verifyFacts,
  verifyHypotheses,
} from "./summaryGrounding";
import { writeEvent } from "./timelineService";

const log = logger.child({ service: "summaryService" });

const SUMMARY_TITLE: Record<SummaryType, string> = {
  company_brief: "Company Brief",
  people_brief: "People Brief",
  interview_angles: "Interview Angles",
};

interface LlmSummaryResponse {
  summary: string;
  facts: Array<{ statement: string; sources: number[]; quote: string }>;
  hypotheses: Array<{ statement: string; basedOn: number[] }>;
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
      summary: {
        type: "string",
        description: "Markdown brief; every factual sentence cites [n]",
      },
      facts: {
        type: "array",
        items: {
          type: "object",
          properties: {
            statement: { type: "string" },
            sources: { type: "array", items: { type: "integer" } },
            quote: {
              type: "string",
              description: "Word-for-word quote from a cited source",
            },
          },
          required: ["statement", "sources", "quote"],
          additionalProperties: false,
        },
      },
      hypotheses: {
        type: "array",
        items: {
          type: "object",
          properties: {
            statement: { type: "string" },
            basedOn: { type: "array", items: { type: "integer" } },
          },
          required: ["statement", "basedOn"],
          additionalProperties: false,
        },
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
  const excerpts = formatEvidence(
    buildEvidence(sources, sourceLimit, excerptMaxChars),
  );
  const peopleSection = context?.people
    ? `\n\n## People (already extracted from the sources)\n${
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

export async function hasSummarySources(dossierId: string): Promise<boolean> {
  const sources = await sourceRepo.findByDossier(dossierId);
  return sources.some(isAcceptedSource);
}

// Your own decisions first, then the scorer's surest; keeps them inside the source limit.
const CONFIDENCE_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
function summaryRank(s: InvestigatorSource): number {
  return s.reviewedBy === "user"
    ? -1
    : (CONFIDENCE_RANK[s.confidence ?? ""] ?? 3);
}

export async function regenerateSummary(
  dossierId: string,
  summaryType: SummaryType,
  runId?: string | null,
  researchQuestion?: string | null,
): Promise<InvestigatorSummary> {
  const dossier = await dossierRepo.findById(dossierId);
  if (!dossier) throw notFound("Dossier not found");

  const sources = (await sourceRepo.findByDossier(dossierId))
    .filter(isAcceptedSource)
    .sort((a, b) => summaryRank(a) - summaryRank(b));
  if (sources.length === 0) {
    throw unprocessableEntity(
      "No usable sources yet. Accept at least one source in the Sources tab before generating a summary.",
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
        {
          role: "system",
          content: `${summarySettings.systemPromptTemplate}\n${GROUNDING_RULES}`,
        },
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

  // Not sanitizeUnknown: that's a log sanitizer and cut every brief to 800 chars.
  const sanitized = result.data as unknown as Record<string, unknown>;
  const rawBody =
    typeof sanitized.summary === "string" ? sanitized.summary.trim() : "";
  if (!rawBody) throw failed("missing summary text");

  // Everything the model was allowed to use; any detail outside it is invented.
  const evidence = buildEvidence(
    sources,
    summarySettings.sourceLimit,
    summarySettings.excerptMaxChars,
  );
  const corpus = buildCorpus(evidence, [
    dossier.companyName,
    dossier.companyUrl,
    researchQuestion,
    ...(people ?? []).map((p) => `${p.fullName} ${p.title ?? ""}`),
  ]);
  const cleaned = removeUnsupported(rawBody, corpus);
  const { text: body, cited } = fixCitations(cleaned.text, evidence.length);
  const facts = verifyFacts(sanitized.facts, evidence, corpus);
  const hypothesesJson = verifyHypotheses(
    sanitized.hypotheses,
    evidence,
    corpus,
  );
  if (cleaned.removed.length > 0 || facts.dropped > 0) {
    log.info("Removed unsupported summary content", {
      dossierId,
      summaryType,
      removedSentences: cleaned.removed.length,
      droppedFacts: facts.dropped,
    });
  }
  const removedNote = cleaned.removed.length
    ? `\n\n> **${cleaned.removed.length} statement${cleaned.removed.length === 1 ? "" : "s"} removed** because the sources don't back ${cleaned.removed.length === 1 ? "it" : "them"}:\n${cleaned.removed
        .map((r) => `> - ~~${r.replace(/\n/g, " ")}~~`)
        .join("\n")}`
    : "";
  if (!body)
    throw failed("no statement in the summary was backed by the sources");
  const bodyMarkdown = `${body}${removedNote}${sourceListMarkdown(evidence, cited)}`;
  const factsJson = facts.kept;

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
