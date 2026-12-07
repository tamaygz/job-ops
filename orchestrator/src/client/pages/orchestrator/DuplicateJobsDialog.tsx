import * as api from "@client/api";
import { findDuplicateJobGroups } from "@shared/job-matching.js";
import type { JobListItem, JobStatus } from "@shared/types";
import { ExternalLink, Loader2 } from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { showErrorToast } from "@/client/lib/error-toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { JobStatusBadge } from "./JobStatusBadge";

const STATUS_RANK: Partial<Record<JobStatus, number>> = {
  in_progress: 5,
  applied: 4,
  ready: 3,
  processing: 2,
  discovered: 1,
};

// Default keeper: furthest along, then best score, then newest.
export function pickDefaultKeeper(group: JobListItem[]): JobListItem {
  return [...group].sort(
    (a, b) =>
      (STATUS_RANK[b.status] ?? 0) - (STATUS_RANK[a.status] ?? 0) ||
      (b.suitabilityScore ?? -1) - (a.suitabilityScore ?? -1) ||
      b.discoveredAt.localeCompare(a.discoveredAt),
  )[0];
}

interface DuplicateJobsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobs: JobListItem[];
  onMerged: () => Promise<void>;
}

export const DuplicateJobsDialog: React.FC<DuplicateJobsDialogProps> = ({
  open,
  onOpenChange,
  jobs,
  onMerged,
}) => {
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const groups = useMemo(
    () =>
      open
        ? findDuplicateJobGroups(jobs.filter((job) => !dismissed.has(job.id)))
        : [],
    [open, jobs, dismissed],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Review duplicate jobs</DialogTitle>
          <DialogDescription>
            Pick the listing to keep in each group and untick anything that
            isn't really a duplicate. Merging moves notes to the kept job and
            permanently deletes the others.
          </DialogDescription>
        </DialogHeader>
        {groups.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No duplicates found.
          </p>
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <DuplicateGroup
                key={group.map((job) => job.id).join(":")}
                group={group}
                onMerged={onMerged}
                onDismiss={() =>
                  setDismissed(
                    (prev) => new Set([...prev, ...group.map((job) => job.id)]),
                  )
                }
              />
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

const DuplicateGroup: React.FC<{
  group: JobListItem[];
  onMerged: () => Promise<void>;
  onDismiss: () => void;
}> = ({ group, onMerged, onDismiss }) => {
  const [keepId, setKeepId] = useState(() => pickDefaultKeeper(group).id);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [isMerging, setIsMerging] = useState(false);
  const duplicateIds = group
    .map((job) => job.id)
    .filter((id) => id !== keepId && !excluded.has(id));

  const handleMerge = async () => {
    setIsMerging(true);
    try {
      const result = await api.mergeDuplicateJobs({ keepId, duplicateIds });
      toast.success(
        `Removed ${result.deleted.length} duplicate${result.deleted.length === 1 ? "" : "s"}` +
          (result.skipped.length
            ? `, ${result.skipped.length} busy and skipped`
            : ""),
      );
      await onMerged();
    } catch (error) {
      showErrorToast(error, "Failed to merge duplicates");
    } finally {
      setIsMerging(false);
    }
  };

  return (
    <div className="rounded-lg border p-3">
      <RadioGroup value={keepId} onValueChange={setKeepId} className="gap-2">
        {group.map((job) => {
          const isKeeper = job.id === keepId;
          return (
            <div
              key={job.id}
              className="grid grid-cols-[auto_auto_1fr_auto] items-center gap-3 text-sm"
            >
              <RadioGroupItem value={job.id} aria-label={`Keep ${job.title}`} />
              <Checkbox
                checked={!isKeeper && !excluded.has(job.id)}
                disabled={isKeeper}
                aria-label={`Delete ${job.title}`}
                onCheckedChange={(checked) =>
                  setExcluded((prev) => {
                    const next = new Set(prev);
                    if (checked) next.delete(job.id);
                    else next.add(job.id);
                    return next;
                  })
                }
              />
              <div className="min-w-0">
                <div className="truncate font-medium">
                  {job.title}
                  {isKeeper && (
                    <span className="ml-2 text-xs text-emerald-500">keep</span>
                  )}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {job.employer}
                  {job.location ? ` · ${job.location}` : ""} · {job.source} ·
                  found {job.discoveredAt.slice(0, 10)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <JobStatusBadge status={job.status} />
                <span className="w-8 text-right tabular-nums">
                  {job.suitabilityScore ?? "–"}
                </span>
                <a
                  href={job.jobUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open listing"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
              </div>
            </div>
          );
        })}
      </RadioGroup>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          Not duplicates
        </Button>
        <Button
          variant="destructive"
          size="sm"
          disabled={isMerging || duplicateIds.length === 0}
          onClick={() => void handleMerge()}
        >
          {isMerging && <Loader2 className="h-4 w-4 animate-spin" />}
          Keep 1, delete {duplicateIds.length}
        </Button>
      </div>
    </div>
  );
};
