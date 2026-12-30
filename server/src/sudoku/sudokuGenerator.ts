import type { SudokuDifficulty } from '../types/socket.js';

export interface GeneratedSudoku {
  puzzle: number[];
  solution: number[];
  difficulty: SudokuDifficulty;
  initialFilledCount: number;
}

const ALL_DIGITS_MASK = 0x3fe; // bits 1..9

const TARGET_CLUES: Record<SudokuDifficulty, { min: number; max: number }> = {
  easy: { min: 38, max: 42 },
  medium: { min: 31, max: 34 },
  hard: { min: 25, max: 27 },
};

function boxIndex(row: number, col: number): number {
  return Math.floor(row / 3) * 3 + Math.floor(col / 3);
}

function shuffleInPlace<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

function popcount(mask: number): number {
  let count = 0;
  let value = mask;
  while (value !== 0) {
    value &= value - 1;
    count += 1;
  }
  return count;
}

function generateCompleteSolution(): number[] {
  const board = new Array<number>(81).fill(0);
  const rowMask = new Array<number>(9).fill(0);
  const colMask = new Array<number>(9).fill(0);
  const boxMask = new Array<number>(9).fill(0);

  function fillCell(idx: number): boolean {
    if (idx === 81) return true;

    const row = Math.floor(idx / 9);
    const col = idx % 9;
    const box = boxIndex(row, col);
    const used = rowMask[row] | colMask[col] | boxMask[box];
    const available = ALL_DIGITS_MASK & ~used;
    if (available === 0) return false;

    const digits: number[] = [];
    for (let d = 1; d <= 9; d += 1) {
      if ((available & (1 << d)) !== 0) {
        digits.push(d);
      }
    }
    shuffleInPlace(digits);

    for (const digit of digits) {
      const bit = 1 << digit;
      board[idx] = digit;
      rowMask[row] |= bit;
      colMask[col] |= bit;
      boxMask[box] |= bit;

      if (fillCell(idx + 1)) {
        return true;
      }

      board[idx] = 0;
      rowMask[row] &= ~bit;
      colMask[col] &= ~bit;
      boxMask[box] &= ~bit;
    }

    return false;
  }

  fillCell(0);
  return board;
}

/**
 * Cuenta soluciones válidas deteniéndose al alcanzar `limit` (típicamente 2 para verificar unicidad).
 * Usa heurística MRV (celda con menos candidatos) y máscaras de bits para velocidad < 1 ms.
 */
export function countSolutions(grid: readonly number[], limit = 2): number {
  const board = grid.slice();
  const rowMask = new Array<number>(9).fill(0);
  const colMask = new Array<number>(9).fill(0);
  const boxMask = new Array<number>(9).fill(0);

  for (let i = 0; i < 81; i += 1) {
    const val = board[i];
    if (val === 0) continue;
    if (val < 1 || val > 9) return 0;
    const row = Math.floor(i / 9);
    const col = i % 9;
    const box = boxIndex(row, col);
    const bit = 1 << val;
    if (
      (rowMask[row] & bit) !== 0 ||
      (colMask[col] & bit) !== 0 ||
      (boxMask[box] & bit) !== 0
    ) {
      return 0;
    }
    rowMask[row] |= bit;
    colMask[col] |= bit;
    boxMask[box] |= bit;
  }

  let solutions = 0;

  function search(): void {
    if (solutions >= limit) return;

    let bestIdx = -1;
    let bestMask = 0;
    let minCandidates = 10;

    for (let i = 0; i < 81; i += 1) {
      if (board[i] !== 0) continue;
      const row = Math.floor(i / 9);
      const col = i % 9;
      const box = boxIndex(row, col);
      const available =
        ALL_DIGITS_MASK & ~(rowMask[row] | colMask[col] | boxMask[box]);
      if (available === 0) return;

      const count = popcount(available);
      if (count < minCandidates) {
        minCandidates = count;
        bestIdx = i;
        bestMask = available;
        if (count === 1) break;
      }
    }

    if (bestIdx === -1) {
      solutions += 1;
      return;
    }

    const row = Math.floor(bestIdx / 9);
    const col = bestIdx % 9;
    const box = boxIndex(row, col);

    for (let d = 1; d <= 9; d += 1) {
      const bit = 1 << d;
      if ((bestMask & bit) === 0) continue;

      board[bestIdx] = d;
      rowMask[row] |= bit;
      colMask[col] |= bit;
      boxMask[box] |= bit;

      search();

      board[bestIdx] = 0;
      rowMask[row] &= ~bit;
      colMask[col] &= ~bit;
      boxMask[box] &= ~bit;

      if (solutions >= limit) return;
    }
  }

  search();
  return solutions;
}

export function countFilledCells(grid: readonly number[]): number {
  let count = 0;
  for (let i = 0; i < grid.length; i += 1) {
    if (grid[i] >= 1 && grid[i] <= 9) {
      count += 1;
    }
  }
  return count;
}

/**
 * Genera un Sudoku 9x9 con solución única garantizada para la dificultad indicada.
 */
export function generateSudoku(difficulty: SudokuDifficulty): GeneratedSudoku {
  const { min, max } = TARGET_CLUES[difficulty];
  const targetClues = min + Math.floor(Math.random() * (max - min + 1));

  const solution = generateCompleteSolution();
  const puzzle = solution.slice();
  const indices = shuffleInPlace(Array.from({ length: 81 }, (_, i) => i));

  let remainingClues = 81;
  for (const idx of indices) {
    if (remainingClues <= targetClues) break;

    const backup = puzzle[idx];
    puzzle[idx] = 0;

    if (countSolutions(puzzle, 2) === 1) {
      remainingClues -= 1;
    } else {
      puzzle[idx] = backup;
    }
  }

  return {
    puzzle,
    solution,
    difficulty,
    initialFilledCount: countFilledCells(puzzle),
  };
}

/**
 * Valida una solución completa de 81 celdas contra las pistas fijas del tablero inicial
 * y las reglas clásicas de filas, columnas y bloques 3x3.
 */
export function validateSudokuSubmission(
  puzzle: readonly number[],
  grid: readonly number[]
): boolean {
  if (puzzle.length !== 81 || grid.length !== 81) {
    return false;
  }

  const rowMask = new Array<number>(9).fill(0);
  const colMask = new Array<number>(9).fill(0);
  const boxMask = new Array<number>(9).fill(0);

  for (let i = 0; i < 81; i += 1) {
    const val = grid[i];
    if (!Number.isInteger(val) || val < 1 || val > 9) {
      return false;
    }

    const clue = puzzle[i];
    if (clue !== 0 && val !== clue) {
      return false;
    }

    const row = Math.floor(i / 9);
    const col = i % 9;
    const box = boxIndex(row, col);
    const bit = 1 << val;

    if (
      (rowMask[row] & bit) !== 0 ||
      (colMask[col] & bit) !== 0 ||
      (boxMask[box] & bit) !== 0
    ) {
      return false;
    }

    rowMask[row] |= bit;
    colMask[col] |= bit;
    boxMask[box] |= bit;
  }

  for (let k = 0; k < 9; k += 1) {
    if (
      rowMask[k] !== ALL_DIGITS_MASK ||
      colMask[k] !== ALL_DIGITS_MASK ||
      boxMask[k] !== ALL_DIGITS_MASK
    ) {
      return false;
    }
  }

  return true;
}
