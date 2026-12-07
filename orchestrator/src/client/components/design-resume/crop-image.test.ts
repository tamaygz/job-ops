import { describe, expect, it } from "vitest";
import { outputScale, rotatedSize } from "./crop-image";

describe("rotatedSize", () => {
  it("keeps the size at 0° and swaps the sides at 90°", () => {
    expect(rotatedSize(400, 300, 0)).toEqual({ width: 400, height: 300 });
    const quarter = rotatedSize(400, 300, 90);
    expect(quarter.width).toBeCloseTo(300);
    expect(quarter.height).toBeCloseTo(400);
  });

  it("grows the bounding box for diagonal rotations", () => {
    const diagonal = rotatedSize(100, 100, 45);
    expect(diagonal.width).toBeCloseTo(141.42, 1);
    expect(diagonal.height).toBeCloseTo(141.42, 1);
  });
});

describe("outputScale", () => {
  it("never upscales small crops", () => {
    expect(outputScale({ width: 300, height: 300 })).toBe(1);
  });

  it("caps the long edge at 1024px", () => {
    expect(outputScale({ width: 4096, height: 2048 })).toBe(0.25);
  });
});
