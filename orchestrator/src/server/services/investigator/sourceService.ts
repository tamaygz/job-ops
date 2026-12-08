import { createHash } from "node:crypto";
import { notFound } from "@infra/errors";
import { logger } from "@infra/logger";
import * as dossierRepo from "@server/repositories/investigatorDossierRepository";
import * as sourceRepo from "@server/repositories/investigatorSourceRepository";
import type {
  CreateInvestigatorSourceInput,
  InvestigatorSource,
  ReviewState,
  SourceType,
  UpdateInvestigatorSourceInput,
} from "@shared/types";
import {
  isCompanyHost,
  normalizeHost,
  scoreSource,
  userHostDecisions,
} from "./sourceConfidence";
import { writeEvent } from "./timelineService";

const log = logger.child({ service: "sourceService" });

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function computeContentHash(excerpt: string): string {
  return createHash("sha256")
    .update(excerpt.trim().toLowerCase())
    .digest("hex");
}

function deriveSourceHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export type SaveSourceResult = {
  source: InvestigatorSource;
  deduplicated: boolean;
};

export async function saveSource(
  dossierId: string,
  input: CreateInvestigatorSourceInput,
): Promise<SaveSourceResult> {
  const dossier = await dossierRepo.findById(dossierId);
  if (!dossier) {
    throw notFound(`Dossier ${dossierId} not found`);
  }

  const contentHash = computeContentHash(input.capturedExcerpt);
  const existing = await sourceRepo.findByContentHash(dossierId, contentHash);
  if (existing) {
    log.info("Source dedup: returning existing source", {
      dossierId,
      sourceId: existing.id,
      sourceType: existing.sourceType,
    });
    return { source: existing, deduplicated: true };
  }

  const sourceHost = deriveSourceHost(input.url);
  // An explicit state comes from a person; otherwise the scorer decides.
  const decision = input.reviewState
    ? {
        reviewState: input.reviewState,
        confidence: null,
        confidenceReason: null,
        reviewedBy: "user" as const,
      }
    : {
        ...scoreSource(
          {
            sourceType: input.sourceType,
            sourceHost,
            url: input.url ?? null,
            title: input.title,
            capturedExcerpt: input.capturedExcerpt,
          },
          dossier,
          userHostDecisions(
            await sourceRepo.findByDossier(dossierId),
            dossier.companyUrl,
          ),
        ),
        reviewedBy: "system" as const,
      };

  const source = await sourceRepo.create({
    dossierId,
    runId: input.runId ?? null,
    sourceType: input.sourceType,
    title: input.title,
    url: input.url ?? null,
    sourceHost,
    capturedExcerpt: input.capturedExcerpt,
    retrievedAt: input.retrievedAt,
    reviewerNote: input.reviewerNote ?? null,
    contentHash,
    ...decision,
  });

  await writeEvent(
    dossierId,
    "source_saved",
    { sourceId: source.id, sourceType: source.sourceType },
    { runId: input.runId ?? null, occurredAt: nowSeconds() },
  );

  log.info("Source saved", {
    dossierId,
    sourceId: source.id,
    sourceType: source.sourceType,
  });

  return { source, deduplicated: false };
}

export async function updateSource(
  sourceId: string,
  data: UpdateInvestigatorSourceInput,
): Promise<InvestigatorSource> {
  const existing = await sourceRepo.findById(sourceId);
  if (!existing) {
    throw notFound(`Source ${sourceId} not found`);
  }

  const reviewStateChanged =
    data.reviewState !== undefined && data.reviewState !== existing.reviewState;

  const updated = await sourceRepo.update(sourceId, {
    sourceType: data.sourceType,
    title: data.title,
    url: data.url,
    sourceHost: data.url !== undefined ? deriveSourceHost(data.url) : undefined,
    capturedExcerpt: data.capturedExcerpt,
    retrievedAt: data.retrievedAt,
    reviewState: data.reviewState,
    reviewedBy: reviewStateChanged ? "user" : undefined,
    reviewerNote: data.reviewerNote,
  });

  if (!updated) {
    throw notFound(`Source ${sourceId} not found after update`);
  }

  if (reviewStateChanged) {
    await applyDecisionToHost(updated);
  }

  if (reviewStateChanged) {
    await writeEvent(
      existing.dossierId,
      "source_reviewed",
      {
        sourceId,
        sourceType: updated.sourceType,
        reviewState: updated.reviewState,
      },
      { occurredAt: nowSeconds() },
    );
  }

  log.info("Source updated", {
    sourceId,
    dossierId: existing.dossierId,
    sourceType: updated.sourceType,
  });

  return updated;
}

export async function deleteSource(sourceId: string): Promise<void> {
  const deleted = await sourceRepo.deleteById(sourceId);
  if (!deleted) {
    throw notFound(`Source ${sourceId} not found`);
  }
}

export async function listSources(
  dossierId: string,
  filters?: { reviewState?: ReviewState; sourceType?: SourceType },
): Promise<InvestigatorSource[]> {
  await scoreUnscoredSources(dossierId);
  return sourceRepo.findByDossier(dossierId, filters);
}

/**
 * A person's accept/reject on a third-party host applies to every other source
 * from that host they have not decided themselves. The company's own domain is
 * excluded: one outdated page there says nothing about the rest.
 */
async function applyDecisionToHost(source: InvestigatorSource): Promise<void> {
  const host = normalizeHost(source.sourceHost);
  if (!host || source.reviewState === "outdated") return;
  if (source.reviewState === "unreviewed") return;
  const dossier = await dossierRepo.findById(source.dossierId);
  if (!dossier || isCompanyHost(host, dossier.companyUrl)) return;

  const accepted =
    source.reviewState === "verified" ||
    source.reviewState === "low_confidence";
  const siblings = (await sourceRepo.findByDossier(source.dossierId)).filter(
    (s) =>
      s.id !== source.id &&
      s.reviewedBy !== "user" &&
      normalizeHost(s.sourceHost) === host &&
      s.reviewState !== source.reviewState,
  );
  for (const s of siblings) {
    await sourceRepo.update(s.id, {
      reviewState: source.reviewState,
      reviewedBy: "system",
      confidence: accepted ? "high" : "low",
      confidenceReason: `Same domain as a source you ${accepted ? "accepted" : "rejected"} (${host})`,
    });
  }
}

/**
 * Accept or reject every source still waiting for review, optionally only those
 * from one host. Returns how many changed.
 */
export async function reviewPendingSources(
  dossierId: string,
  reviewState: Extract<ReviewState, "verified" | "rejected">,
  host?: string | null,
): Promise<number> {
  const dossier = await dossierRepo.findById(dossierId);
  if (!dossier) throw notFound(`Dossier ${dossierId} not found`);
  const wanted = normalizeHost(host);
  const pending = (await sourceRepo.findByDossier(dossierId)).filter(
    (s) =>
      s.reviewState === "unreviewed" &&
      (!wanted || normalizeHost(s.sourceHost) === wanted),
  );
  for (const s of pending) {
    await sourceRepo.update(s.id, { reviewState, reviewedBy: "user" });
  }
  if (pending.length > 0) {
    await writeEvent(
      dossierId,
      "source_reviewed",
      { count: pending.length, reviewState, host: wanted },
      { occurredAt: nowSeconds() },
    );
  }
  return pending.length;
}

/** Score sources saved before automatic scoring existed. Idempotent. */
export async function scoreUnscoredSources(dossierId: string): Promise<void> {
  const sources = await sourceRepo.findByDossier(dossierId);
  const unscored = sources.filter(
    (s) =>
      s.reviewState === "unreviewed" &&
      s.confidence === null &&
      s.reviewedBy === null,
  );
  if (unscored.length === 0) return;
  const dossier = await dossierRepo.findById(dossierId);
  if (!dossier) return;
  const decisions = userHostDecisions(sources, dossier.companyUrl);
  for (const s of unscored) {
    await sourceRepo.update(s.id, {
      ...scoreSource(s, dossier, decisions),
      reviewedBy: "system",
    });
  }
}
