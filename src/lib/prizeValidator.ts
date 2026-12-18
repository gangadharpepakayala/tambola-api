import type { PrizeCode, TicketGrid } from "../types";

export interface PrizeValidationResult {
  valid: boolean;
  reason?: string;
  matchedNumbers: number[];
}

function getAllTicketNumbers(grid: TicketGrid): number[] {
  const nums: number[] = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 9; c++) {
      const val = grid[r][c];
      if (val !== null) nums.push(val);
    }
  }
  return nums;
}

function getRowNumbers(grid: TicketGrid, row: number): number[] {
  const nums: number[] = [];
  for (let c = 0; c < 9; c++) {
    const val = grid[row][c];
    if (val !== null) nums.push(val);
  }
  return nums;
}

function getFourCornerNumbers(grid: TicketGrid): number[] {
  const topRow = getRowNumbers(grid, 0);
  const bottomRow = getRowNumbers(grid, 2);
  if (topRow.length < 2 || bottomRow.length < 2) {
    return [];
  }
  return [
    topRow[0],
    topRow[topRow.length - 1],
    bottomRow[0],
    bottomRow[bottomRow.length - 1],
  ];
}

/**
 * Validates a prize claim strictly against the server-called numbers set.
 */
export function validatePrizeClaim(
  prizeCode: PrizeCode,
  grid: TicketGrid,
  calledNumbers: Set<number>
): PrizeValidationResult {
  const allNumbers = getAllTicketNumbers(grid);

  switch (prizeCode) {
    case "EARLY_FIVE": {
      const matched = allNumbers.filter((n) => calledNumbers.has(n));
      if (matched.length >= 5) {
        return { valid: true, matchedNumbers: matched.slice(0, 5) };
      }
      return {
        valid: false,
        reason: `Need 5 called numbers on ticket, only ${matched.length} called so far`,
        matchedNumbers: matched,
      };
    }

    case "TOP_LINE": {
      const rowNums = getRowNumbers(grid, 0);
      const missing = rowNums.filter((n) => !calledNumbers.has(n));
      if (missing.length === 0 && rowNums.length === 5) {
        return { valid: true, matchedNumbers: rowNums };
      }
      return {
        valid: false,
        reason: `Top line incomplete (${5 - missing.length}/5 called)`,
        matchedNumbers: rowNums.filter((n) => calledNumbers.has(n)),
      };
    }

    case "MIDDLE_LINE": {
      const rowNums = getRowNumbers(grid, 1);
      const missing = rowNums.filter((n) => !calledNumbers.has(n));
      if (missing.length === 0 && rowNums.length === 5) {
        return { valid: true, matchedNumbers: rowNums };
      }
      return {
        valid: false,
        reason: `Middle line incomplete (${5 - missing.length}/5 called)`,
        matchedNumbers: rowNums.filter((n) => calledNumbers.has(n)),
      };
    }

    case "BOTTOM_LINE": {
      const rowNums = getRowNumbers(grid, 2);
      const missing = rowNums.filter((n) => !calledNumbers.has(n));
      if (missing.length === 0 && rowNums.length === 5) {
        return { valid: true, matchedNumbers: rowNums };
      }
      return {
        valid: false,
        reason: `Bottom line incomplete (${5 - missing.length}/5 called)`,
        matchedNumbers: rowNums.filter((n) => calledNumbers.has(n)),
      };
    }

    case "FOUR_CORNERS": {
      const corners = getFourCornerNumbers(grid);
      const missing = corners.filter((n) => !calledNumbers.has(n));
      if (missing.length === 0 && corners.length === 4) {
        return { valid: true, matchedNumbers: corners };
      }
      return {
        valid: false,
        reason: `Four corners incomplete (${4 - missing.length}/4 called)`,
        matchedNumbers: corners.filter((n) => calledNumbers.has(n)),
      };
    }

    case "FULL_HOUSE":
    case "SECOND_FULL_HOUSE":
    case "THIRD_FULL_HOUSE": {
      const missing = allNumbers.filter((n) => !calledNumbers.has(n));
      if (missing.length === 0 && allNumbers.length === 15) {
        return { valid: true, matchedNumbers: allNumbers };
      }
      return {
        valid: false,
        reason: `Full House incomplete (${15 - missing.length}/15 called)`,
        matchedNumbers: allNumbers.filter((n) => calledNumbers.has(n)),
      };
    }

    default:
      return { valid: false, reason: "Unknown prize category", matchedNumbers: [] };
  }
}
