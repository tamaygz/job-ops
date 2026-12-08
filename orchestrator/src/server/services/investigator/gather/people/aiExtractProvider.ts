import { logger } from "@infra/logger";
import { sanitizeError, sanitizeUnknown } from "@infra/sanitize";
import * as peopleRepo from "@server/repositories/investigatorPeopleRepository";
import * as sourceRepo from "@server/repositories/investigatorSourceRepository";
import * as peopleService from "@server/services/investigator/peopleService";
import type { JsonSchemaDefinition } from "@server/services/llm/types";
import {
  createConfiguredLlmService,
  resolveLlmModel,
} from "@server/services/modelSelection";
import type { InvestigatorSource } from "@shared/types";
import { PersonType } from "@shared/types";
import { isAcceptedSource } from "../../sourceConfidence";
import type { InvestigatorProvider } from "../types";
import { normalizeWhitespace } from "../utils/text";
import { personConfidence } from "./sourceTextProvider";

const log = logger.child({ service: "investigatorAiPeople" });

const MAX_PEOPLE = 25;
const MAX_CHUNK_CHARS = 40_000;
const MAX_CALLS = 3;
const PRIORITY_TYPES = new Set(["company_site", "public_profile"]);
const PERSON_TYPES = Object.values(PersonType);

const PEOPLE_SCHEMA: JsonSchemaDefinition = {
  name: "investigator_people",
  schema: {
    type: "object",
    properties: {
      people: {
        type: "array",
        items: {
          type: "object",
          properties: {
            fullName: { type: "string" },
            title: { type: "string", description: "Role at the company" },
            personType: { type: "string", enum: PERSON_TYPES },
            sourceIndex: {
              type: "integer",
              description: "Number of the source that names the person",
            },
            evidence: {
              type: "string",
              description: "Short quote from that source",
            },
          },
          required: [
            "fullName",
            "title",
            "personType",
            "sourceIndex",
            "evidence",
          ],
          additionalProperties: false,
        },
      },
    },
    required: ["people"],
    additionalProperties: false,
  },
};

type ExtractedPerson = {
  fullName: string;
  title: string;
  personType: string;
  sourceIndex: number;
  evidence: string;
};

type Entry = { index: number; source: InvestigatorSource; text: string };

function systemPrompt(companyName: string): string {
  return (
    `Extract real individual people affiliated with ${companyName} who are explicitly named in the numbered sources, with their role there. ` +
    "Use only names written in the sources; never invent, complete or translate names, and skip people named by first name only. " +
    `Skip people clearly not at ${companyName} (customers, investors' staff, authors of unrelated articles). ` +
    "Set sourceIndex to the number of the source that names the person, title to their role copied as written in that source " +
    "(empty string if the source doesn't state it; never guess a role), and evidence to a short quote copied word for word from that source. " +
    "Do not use prior knowledge about the company or its people."
  );
}

const normalizeName = (value: string) =>
  value.replace(/\s+/g, " ").trim().toLowerCase();

const words = (value: string) =>
  value
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Whole-word match, so "Anna Lee" doesn't match inside "Joanna Leeds". */
function containsPhrase(haystack: string, phrase: string): boolean {
  const h = ` ${words(haystack).join(" ")} `;
  return h.includes(` ${words(phrase).join(" ")} `);
}

const TITLE_FILLER = new Set(["of", "and", "the", "for", "at", "in", "&"]);

/** Keep the role only if the source states every meaningful word of it. */
export function groundedTitle(title: string, sourceText: string): string {
  const known = new Set(words(sourceText));
  const ok = words(title).every((w) => TITLE_FILLER.has(w) || known.has(w));
  return ok ? title : "";
}

// Priority sources first, each truncated to fit, packed into at most
// MAX_CALLS chunks of MAX_CHUNK_CHARS; anything beyond is not sent.
export function buildChunks(sources: InvestigatorSource[]): Entry[][] {
  const ordered = [
    ...sources.filter((s) => PRIORITY_TYPES.has(s.sourceType)),
    ...sources.filter((s) => !PRIORITY_TYPES.has(s.sourceType)),
  ];
  const chunks: Entry[][] = [];
  let current: Entry[] = [];
  let size = 0;

  for (const [i, source] of ordered.entries()) {
    const header = `[${i + 1}] ${source.title}${source.url ? ` (${source.url})` : ""}\n`;
    const text =
      `${header}${normalizeWhitespace(source.capturedExcerpt)}`.slice(
        0,
        MAX_CHUNK_CHARS,
      );
    if (size + text.length > MAX_CHUNK_CHARS && current.length > 0) {
      chunks.push(current);
      if (chunks.length === MAX_CALLS) return chunks;
      current = [];
      size = 0;
    }
    current.push({ index: i + 1, source, text });
    size += text.length + 2;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export const aiExtractPeopleProvider: InvestigatorProvider = {
  id: "ai_extract",
  displayName: "AI people extraction",
  phase: "people",
  async run(context) {
    // Only sources accepted as being about this company; others may name strangers.
    const sources = (await sourceRepo.findByDossier(context.dossierId)).filter(
      (s) => isAcceptedSource(s) && s.capturedExcerpt.trim(),
    );
    if (sources.length === 0) {
      return { status: "skipped", message: "No sources to parse" };
    }

    const chunks = buildChunks(sources);
    const entries = new Map(chunks.flat().map((e) => [e.index, e]));

    const existing = await peopleRepo.findByDossier(context.dossierId);
    const keys = new Set(
      existing.map(
        (p) => `${normalizeName(p.fullName)}|${p.title?.toLowerCase() ?? ""}`,
      ),
    );
    const names = new Set(existing.map((p) => normalizeName(p.fullName)));

    let llm: Awaited<ReturnType<typeof createConfiguredLlmService>>;
    let model: string;
    try {
      [model, llm] = await Promise.all([
        resolveLlmModel("default"),
        createConfiguredLlmService("default"),
      ]);
    } catch (error) {
      log.warn("AI people extraction unavailable", {
        dossierId: context.dossierId,
        error: sanitizeError(
          error instanceof Error ? error : new Error(String(error)),
        ),
      });
      return {
        status: "failed",
        message: "AI people extraction: LLM not configured",
      };
    }

    let created = 0;
    let failedCalls = 0;
    let dropped = 0;

    for (const chunk of chunks) {
      if (created >= MAX_PEOPLE) break;
      let people: ExtractedPerson[];
      try {
        const result = await llm.callJson<{ people: ExtractedPerson[] }>({
          model,
          messages: [
            {
              role: "system",
              content: systemPrompt(context.dossier.companyName),
            },
            {
              role: "user",
              content: `Company: ${context.dossier.companyName}\n\n## Sources\n${chunk
                .map((e) => e.text)
                .join("\n\n")}`,
            },
          ],
          jsonSchema: PEOPLE_SCHEMA,
          maxRetries: 1,
        });
        if (!result.success || !Array.isArray(result.data?.people)) {
          throw result.success ? "empty response" : result.error;
        }
        people = result.data.people;
      } catch (reason) {
        failedCalls += 1;
        log.warn("AI people extraction call failed", {
          dossierId: context.dossierId,
          reason: sanitizeUnknown(reason),
        });
        continue;
      }

      for (const person of people) {
        if (created >= MAX_PEOPLE) break;
        const entry = entries.get(person?.sourceIndex);
        const fullName =
          typeof person?.fullName === "string"
            ? person.fullName.replace(/\s+/g, " ").trim().slice(0, 200)
            : "";
        const name = normalizeName(fullName);
        // Grounding: a full name (first + last) written in the excerpt the model cited.
        if (
          !entry ||
          words(name).length < 2 ||
          !containsPhrase(entry.text, name)
        ) {
          dropped += 1;
          continue;
        }
        const title =
          typeof person.title === "string"
            ? groundedTitle(person.title.trim().slice(0, 200), entry.text)
            : "";
        const key = `${name}|${title.toLowerCase()}`;
        if (keys.has(key) || (!title && names.has(name))) continue;

        // Store the quote only if it really is one.
        const rawEvidence =
          typeof person.evidence === "string" ? person.evidence.trim() : "";
        const evidence =
          rawEvidence && containsPhrase(entry.text, rawEvidence)
            ? rawEvidence
            : "";
        await peopleService.createPerson(context.dossierId, {
          runId: context.runId,
          fullName,
          personType: PERSON_TYPES.includes(person.personType as PersonType)
            ? (person.personType as PersonType)
            : "employee",
          title: title || null,
          profileUrl: null,
          roleContext: null,
          notes: evidence ? `Evidence: ${evidence.slice(0, 500)}` : null,
          confidenceLabel: personConfidence(entry.source),
          sourceIds: [entry.source.id],
        });
        keys.add(key);
        names.add(name);
        created += 1;
      }
    }

    if (failedCalls === chunks.length) {
      return { status: "failed", message: "AI people extraction failed" };
    }
    const warnings = [
      ...(failedCalls ? [`${failedCalls} AI call(s) failed`] : []),
      ...(dropped ? [`${dropped} ungrounded name(s) dropped`] : []),
    ];
    return {
      status: "success",
      createdCount: created,
      message: [
        `AI extraction saved ${created} people records`,
        ...warnings,
      ].join(" | "),
      warnings: warnings.length ? warnings : undefined,
    };
  },
};
