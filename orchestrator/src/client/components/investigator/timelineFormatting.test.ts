import { describe, expect, it } from "vitest";
import { formatTimelineEventLabel } from "./timelineFormatting";

describe("formatTimelineEventLabel", () => {
  it("labels cancelled runs distinctly from failed runs", () => {
    expect(formatTimelineEventLabel("run_cancelled")).toBe(
      "Research run cancelled",
    );
    expect(formatTimelineEventLabel("run_failed")).toBe("Research run failed");
  });
});
