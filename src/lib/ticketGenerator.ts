import type { TicketGrid } from "../types";
import { secureRandomInt } from "./auth";

const COLUMN_RANGES: readonly [number, number][] = [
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

function shuffleInPlace<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Generates a mathematically valid 3x9 Tambola (Housie) ticket:
 * - 3 rows x 9 columns
 * - 15 numbers total, 5 numbers per row, 4 empty cells per row
 * - Column 0: 1-9, Col 1: 10-19, ..., Col 8: 80-90
 * - Each column has 1 to 3 numbers, sorted ascending top-to-bottom
 * - No duplicate numbers
 */
export function generateTambolaTicket(): TicketGrid {
  // 1. Distribute 15 numbers across 9 columns (each column gets 1..3 numbers)
  const colCounts = new Array<number>(9).fill(1);
  let remaining = 15 - 9; // 6 extra numbers to place
  while (remaining > 0) {
    const col = secureRandomInt(9);
    if (colCounts[col] < 3) {
      colCounts[col]++;
      remaining--;
    }
  }

  // 2. Assign row indices for each column so every row ends up with exactly 5 numbers.
  // Processing columns with count 3 -> 2 -> 1 and always picking rows with the lowest
  // current count guarantees max-min row count difference <= 1, so final counts are [5, 5, 5].
  const rowCounts = [0, 0, 0];
  const colRows: number[][] = Array.from({ length: 9 }, () => []);

  const colOrder = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  shuffleInPlace(colOrder);
  colOrder.sort((a, b) => colCounts[b] - colCounts[a]);

  for (const col of colOrder) {
    const count = colCounts[col];
    if (count === 3) {
      colRows[col] = [0, 1, 2];
      rowCounts[0]++;
      rowCounts[1]++;
      rowCounts[2]++;
    } else {
      // Sort rows by current count ascending, with random tie-breaking
      const rows = [0, 1, 2];
      shuffleInPlace(rows);
      rows.sort((r1, r2) => rowCounts[r1] - rowCounts[r2]);
      const chosen = rows.slice(0, count).sort((a, b) => a - b);
      colRows[col] = chosen;
      for (const r of chosen) {
        rowCounts[r]++;
      }
    }
  }

  // 3. Populate numbers in each column, sorted ascending top-to-bottom
  const grid: TicketGrid = [
    new Array<number | null>(9).fill(null),
    new Array<number | null>(9).fill(null),
    new Array<number | null>(9).fill(null),
  ];

  for (let col = 0; col < 9; col++) {
    const [min, max] = COLUMN_RANGES[col];
    const pool: number[] = [];
    for (let n = min; n <= max; n++) {
      pool.push(n);
    }
    shuffleInPlace(pool);
    const selected = pool.slice(0, colCounts[col]).sort((a, b) => a - b);

    const rows = colRows[col];
    for (let i = 0; i < rows.length; i++) {
      grid[rows[i]][col] = selected[i];
    }
  }

  return grid;
}

export function validateTicketStructure(grid: TicketGrid): { valid: boolean; reason?: string } {
  if (!Array.isArray(grid) || grid.length !== 3) {
    return { valid: false, reason: "Ticket must have 3 rows" };
  }
  const seen = new Set<number>();
  let total = 0;

  for (let r = 0; r < 3; r++) {
    if (!Array.isArray(grid[r]) || grid[r].length !== 9) {
      return { valid: false, reason: `Row ${r} must have 9 columns` };
    }
    let rowCount = 0;
    for (let c = 0; c < 9; c++) {
      const val = grid[r][c];
      if (val !== null) {
        const [min, max] = COLUMN_RANGES[c];
        if (!Number.isInteger(val) || val < min || val > max) {
          return { valid: false, reason: `Value ${val} out of range for column ${c}` };
        }
        if (seen.has(val)) {
          return { valid: false, reason: `Duplicate number ${val}` };
        }
        seen.add(val);
        rowCount++;
        total++;
      }
    }
    if (rowCount !== 5) {
      return { valid: false, reason: `Row ${r} has ${rowCount} numbers instead of 5` };
    }
  }

  if (total !== 15) {
    return { valid: false, reason: `Ticket has ${total} numbers instead of 15` };
  }

  // Verify ascending order per column
  for (let c = 0; c < 9; c++) {
    let prev = -1;
    let colCount = 0;
    for (let r = 0; r < 3; r++) {
      const val = grid[r][c];
      if (val !== null) {
        if (val <= prev) {
          return { valid: false, reason: `Column ${c} is not strictly ascending` };
        }
        prev = val;
        colCount++;
      }
    }
    if (colCount === 0) {
      return { valid: false, reason: `Column ${c} is empty` };
    }
  }

  return { valid: true };
}
