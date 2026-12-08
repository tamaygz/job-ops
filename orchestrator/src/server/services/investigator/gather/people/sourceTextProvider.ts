import * as peopleRepo from "@server/repositories/investigatorPeopleRepository";
import * as sourceRepo from "@server/repositories/investigatorSourceRepository";
import * as peopleService from "@server/services/investigator/peopleService";
import type { ConfidenceLabel, InvestigatorSource } from "@shared/types";
import { isAcceptedSource } from "../../sourceConfidence";
import type { InvestigatorProvider } from "../types";
import {
  extractPeopleCandidates,
  inferPersonType,
  normalizeWhitespace,
} from "../utils/text";

const MAX_PEOPLE = 25;

export function confidenceFromReviewState(
  reviewState: string,
): ConfidenceLabel {
  if (reviewState === "verified") return "high";
  if (reviewState === "low_confidence") return "low";
  return "medium";
}

/** A person inherits the confidence of the source that names them. */
export function personConfidence(source: InvestigatorSource): ConfidenceLabel {
  return source.reviewedBy === "user"
    ? confidenceFromReviewState(source.reviewState)
    : (source.confidence ?? confidenceFromReviewState(source.reviewState));
}

export const sourceTextPeopleProvider: InvestigatorProvider = {
  id: "source_text",
  displayName: "Source text people extraction",
  phase: "people",
  async run(context) {
    const sources = await sourceRepo.findByDossier(context.dossierId);
    if (sources.length === 0) {
      return { status: "skipped", message: "No sources to parse" };
    }

    const existing = await peopleRepo.findByDossier(context.dossierId);
    const existingKeys = new Set(
      existing.map(
        (person) =>
          `${person.fullName.toLowerCase()}|${person.title?.toLowerCase() ?? ""}`,
      ),
    );

    let created = 0;

    for (const source of sources) {
      if (created >= MAX_PEOPLE) break;
      if (!isAcceptedSource(source)) continue;

      const text = normalizeWhitespace(source.capturedExcerpt);
      if (!text) continue;

      const candidates = extractPeopleCandidates(text);
      for (const candidate of candidates) {
        if (created >= MAX_PEOPLE) break;

        const key = `${candidate.fullName.toLowerCase()}|${candidate.title.toLowerCase()}`;
        if (existingKeys.has(key)) continue;

        await peopleService.createPerson(context.dossierId, {
          runId: context.runId,
          fullName: candidate.fullName,
          personType: inferPersonType(candidate.title),
          title: candidate.title,
          profileUrl: null,
          roleContext: null,
          notes: null,
          confidenceLabel: personConfidence(source),
          sourceIds: [source.id],
        });

        existingKeys.add(key);
        created += 1;
      }
    }

    return {
      status: "success",
      createdCount: created,
      message: `Saved ${created} people records`,
    };
  },
};
