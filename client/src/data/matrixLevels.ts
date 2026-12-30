export interface MatrixLevelConfig {
  level: number;
  rows: number;
  cols: number;
  targets: number;
  showDurationMs: number;
}

export const TOTAL_MATRIX_ROUNDS = 12;

export const MATRIX_LEVELS: readonly MatrixLevelConfig[] = [
  { level: 1, rows: 3, cols: 3, targets: 3, showDurationMs: 3000 },
  { level: 2, rows: 3, cols: 3, targets: 4, showDurationMs: 3000 },
  { level: 3, rows: 4, cols: 4, targets: 5, showDurationMs: 3000 },
  { level: 4, rows: 4, cols: 4, targets: 6, showDurationMs: 3000 },
  { level: 5, rows: 5, cols: 5, targets: 7, showDurationMs: 3000 },
  { level: 6, rows: 5, cols: 5, targets: 8, showDurationMs: 3000 },
  { level: 7, rows: 6, cols: 6, targets: 9, showDurationMs: 4000 },
  { level: 8, rows: 6, cols: 6, targets: 10, showDurationMs: 4000 },
  { level: 9, rows: 6, cols: 6, targets: 11, showDurationMs: 4000 },
  { level: 10, rows: 7, cols: 6, targets: 12, showDurationMs: 5000 },
  { level: 11, rows: 7, cols: 6, targets: 13, showDurationMs: 5000 },
  { level: 12, rows: 7, cols: 6, targets: 14, showDurationMs: 5000 },
] as const;

function pickRandomIndices(totalCells: number, count: number): number[] {
  const pool = Array.from({ length: totalCells }, (_, i) => i);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, count).sort((a, b) => a - b);
}

function samePattern(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Genera un conjunto aleatorio de índices objetivo distinto al patrón inmediatamente anterior
 * cuando se repite la misma dificultad.
 */
export function generateMatrixPattern(
  rows: number,
  cols: number,
  targets: number,
  previousPattern?: readonly number[]
): number[] {
  const totalCells = rows * cols;
  let candidate = pickRandomIndices(totalCells, targets);

  if (previousPattern && previousPattern.length === targets) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (!samePattern(candidate, previousPattern)) break;
      candidate = pickRandomIndices(totalCells, targets);
    }
  }

  return candidate;
}
