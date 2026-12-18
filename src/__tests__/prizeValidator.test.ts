import { describe, expect, it } from "vitest";
import { validatePrizeClaim } from "../lib/prizeValidator";
import type { TicketGrid } from "../types";

const sampleGrid: TicketGrid = [
  [1, null, 22, null, 41, null, 63, null, 81],
  [null, 12, null, 34, null, 55, 67, 74, null],
  [7, 19, null, 38, 49, null, null, null, 90],
];

describe("Prize Validation Engine", () => {
  it("validates Early Five only when >= 5 numbers on ticket are called", () => {
    expect(validatePrizeClaim("EARLY_FIVE", sampleGrid, new Set([1, 22, 41, 63])).valid).toBe(false);
    expect(validatePrizeClaim("EARLY_FIVE", sampleGrid, new Set([1, 22, 41, 63, 81])).valid).toBe(true);
  });

  it("validates Top, Middle, and Bottom lines accurately", () => {
    expect(validatePrizeClaim("TOP_LINE", sampleGrid, new Set([1, 22, 41, 63, 81])).valid).toBe(true);
    expect(validatePrizeClaim("TOP_LINE", sampleGrid, new Set([1, 22, 41, 63])).valid).toBe(false);

    expect(validatePrizeClaim("MIDDLE_LINE", sampleGrid, new Set([12, 34, 55, 67, 74])).valid).toBe(true);
    expect(validatePrizeClaim("MIDDLE_LINE", sampleGrid, new Set([12, 34, 55, 67])).valid).toBe(false);

    expect(validatePrizeClaim("BOTTOM_LINE", sampleGrid, new Set([7, 19, 38, 49, 90])).valid).toBe(true);
    expect(validatePrizeClaim("BOTTOM_LINE", sampleGrid, new Set([7, 19, 38, 49])).valid).toBe(false);
  });

  it("validates Four Corners (first & last of top and bottom rows)", () => {
    expect(validatePrizeClaim("FOUR_CORNERS", sampleGrid, new Set([1, 81, 7, 90])).valid).toBe(true);
    expect(validatePrizeClaim("FOUR_CORNERS", sampleGrid, new Set([1, 81, 7])).valid).toBe(false);
  });

  it("validates Full House variants only when all 15 numbers are called", () => {
    const all15 = new Set([1, 22, 41, 63, 81, 12, 34, 55, 67, 74, 7, 19, 38, 49, 90]);
    expect(validatePrizeClaim("FULL_HOUSE", sampleGrid, all15).valid).toBe(true);
    expect(validatePrizeClaim("SECOND_FULL_HOUSE", sampleGrid, all15).valid).toBe(true);
    expect(validatePrizeClaim("THIRD_FULL_HOUSE", sampleGrid, all15).valid).toBe(true);

    all15.delete(90);
    expect(validatePrizeClaim("FULL_HOUSE", sampleGrid, all15).valid).toBe(false);
  });
});
