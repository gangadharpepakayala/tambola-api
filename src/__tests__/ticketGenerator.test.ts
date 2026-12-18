import { describe, expect, it } from "vitest";
import { generateTambolaTicket, validateTicketStructure } from "../lib/ticketGenerator";

describe("Tambola Ticket Generator", () => {
  it("generates mathematically valid 3x9 tickets across 200 samples", () => {
    const columnRanges: [number, number][] = [
      [1, 9],
      [10, 19],
      [20, 29],
      [30, 39],
      [40, 49],
      [50, 59],
      [60, 69],
      [70, 79],
      [80, 90],
    ];

    for (let i = 0; i < 200; i++) {
      const grid = generateTambolaTicket();
      const check = validateTicketStructure(grid);
      expect(check.valid, check.reason).toBe(true);

      // Explicitly assert every rule
      expect(grid).toHaveLength(3);
      const seen = new Set<number>();
      let total = 0;

      for (let r = 0; r < 3; r++) {
        expect(grid[r]).toHaveLength(9);
        const rowNums = grid[r].filter((n): n is number => n !== null);
        expect(rowNums).toHaveLength(5);
        total += rowNums.length;
        for (const n of rowNums) {
          expect(seen.has(n)).toBe(false);
          seen.add(n);
        }
      }
      expect(total).toBe(15);

      for (let c = 0; c < 9; c++) {
        const [min, max] = columnRanges[c];
        const colNums: number[] = [];
        for (let r = 0; r < 3; r++) {
          const val = grid[r][c];
          if (val !== null) {
            expect(val).toBeGreaterThanOrEqual(min);
            expect(val).toBeLessThanOrEqual(max);
            colNums.push(val);
          }
        }
        expect(colNums.length).toBeGreaterThanOrEqual(1);
        expect(colNums.length).toBeLessThanOrEqual(3);
        for (let k = 1; k < colNums.length; k++) {
          expect(colNums[k]).toBeGreaterThan(colNums[k - 1]);
        }
      }
    }
  });
});
