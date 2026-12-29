import { Chess } from 'chess.js';
import type {
  AiDifficulty,
  CriticalMomentInput,
  MistakeSeverity,
  PieceColor,
  PromotionPiece,
  RecordedMove,
} from '../types/socket';

interface DifficultyProfile {
  skillLevel: number;
  depth: number;
  movetime: number;
}

interface SearchEvaluation {
  bestMoveUci: string | null;
  whiteCp: number;
  mateIn: number | null;
}

interface MultiPvLine {
  rank: number;
  firstMoveUci: string;
  whiteCp: number;
  mateIn: number | null;
}

export interface CandidateMoveRiskAssessment {
  isRisky: boolean;
  cpLoss: number;
  allowsMate: boolean;
  bestReplyUci: string | null;
  acceptableReplies: string[];
}

export const STOCKFISH_WORKER_URL = '/stockfish/stockfish-19-lite-single.js';

const DIFFICULTY_PROFILES: Record<AiDifficulty, DifficultyProfile> = {
  easy: { skillLevel: 2, depth: 5, movetime: 250 },
  medium: { skillLevel: 10, depth: 10, movetime: 600 },
  hard: { skillLevel: 20, depth: 15, movetime: 1200 },
};

const ANALYSIS_DEPTH = 10;
const ANALYSIS_MOVETIME_MS = 180;

const RISK_EVAL_DEPTH = 10;
const RISK_BEFORE_MOVETIME_MS = 160;
const RISK_AFTER_MOVETIME_MS = 260;
const RISK_CP_LOSS_THRESHOLD = 150;
const RISK_EQUIVALENCE_CP_MARGIN = 60;

const PIECE_NAMES_ES: Record<string, string> = {
  p: 'Peón',
  n: 'Caballo',
  b: 'Alfil',
  r: 'Torre',
  q: 'Dama',
  k: 'Rey',
};

interface DescribedMove {
  san: string;
  pieceName: string;
  from: string;
  to: string;
}

function debugLog(...args: unknown[]): void {
  if (import.meta.env.DEV) {
    console.debug('[Logonauta:Stockfish]', ...args);
  }
}

function toPromotionPiece(char: string | undefined): PromotionPiece | undefined {
  if (char === 'q' || char === 'r' || char === 'b' || char === 'n') {
    return char;
  }
  return undefined;
}

function parseUciMove(uci: string): {
  from: string;
  to: string;
  promotion?: PromotionPiece;
} | null {
  const cleaned = uci.trim().toLowerCase();
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(cleaned)) {
    return null;
  }
  return {
    from: cleaned.slice(0, 2),
    to: cleaned.slice(2, 4),
    promotion: toPromotionPiece(cleaned[4]),
  };
}

function describeMoveFromUci(
  fen: string,
  uci: string | null
): DescribedMove | null {
  if (!uci) return null;
  const parsed = parseUciMove(uci);
  if (!parsed) return null;
  try {
    const chess = new Chess(fen);
    const move = chess.move({
      from: parsed.from,
      to: parsed.to,
      promotion: parsed.promotion,
    });
    if (!move) return null;
    return {
      san: move.san,
      pieceName: PIECE_NAMES_ES[move.piece] ?? 'Pieza',
      from: move.from,
      to: move.to,
    };
  } catch {
    return null;
  }
}

function formatEvalLabel(whiteCp: number, mateIn: number | null): string {
  if (mateIn !== null) {
    if (mateIn === 0) return 'Mate';
    return mateIn > 0 ? `M${mateIn}` : `-M${Math.abs(mateIn)}`;
  }
  const pawns = whiteCp / 100;
  const sign = pawns > 0 ? '+' : '';
  return `${sign}${pawns.toFixed(1)}`;
}

function classifyLoss(cpLoss: number): MistakeSeverity | null {
  if (cpLoss >= 250) return 'blunder';
  if (cpLoss >= 120) return 'mistake';
  if (cpLoss >= 50) return 'inaccuracy';
  return null;
}

function createAbortError(): Error {
  const err = new Error('STOCKFISH_ABORTED');
  err.name = 'AbortError';
  return err;
}

export class StockfishEngine {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private lineListeners = new Set<(line: string) => void>();
  private queue: Promise<void> = Promise.resolve();

  warmup(): void {
    void this.ensureReady().catch((error: unknown) => {
      console.warn('[Logonauta:Stockfish] No se pudo precargar el Worker:', error);
    });
  }

  private ensureReady(): Promise<void> {
    if (this.readyPromise && this.worker) {
      return this.readyPromise;
    }

    this.readyPromise = new Promise<void>((resolve, reject) => {
      try {
        debugLog('Iniciando Web Worker:', STOCKFISH_WORKER_URL);
        const worker = new Worker(STOCKFISH_WORKER_URL);
        this.worker = worker;

        let uciOk = false;
        const initTimeout = window.setTimeout(() => {
          cleanup();
          this.terminate();
          reject(new Error('Tiempo de espera agotado iniciando Stockfish.'));
        }, 15000);

        const handleLine = (line: string) => {
          if (!uciOk && line === 'uciok') {
            uciOk = true;
            debugLog('Handshake uciok recibido');
            worker.postMessage('isready');
            return;
          }
          if (uciOk && line === 'readyok') {
            debugLog('Stockfish WASM listo (readyok)');
            cleanup();
            resolve();
          }
        };

        const cleanup = () => {
          window.clearTimeout(initTimeout);
          this.lineListeners.delete(handleLine);
        };

        worker.onmessage = (event: MessageEvent<unknown>) => {
          const text = typeof event.data === 'string' ? event.data : '';
          for (const rawLine of text.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line) continue;
            for (const listener of Array.from(this.lineListeners)) {
              listener(line);
            }
          }
        };

        worker.onerror = (event: ErrorEvent) => {
          console.error('[Logonauta:Stockfish] Error en Worker:', event.message || event);
          cleanup();
          this.terminate();
          reject(
            new Error(
              event.message || 'Error al cargar el motor Stockfish WASM.'
            )
          );
        };

        worker.onmessageerror = () => {
          console.error('[Logonauta:Stockfish] Error deserializando mensaje del Worker');
        };

        this.lineListeners.add(handleLine);
        worker.postMessage('uci');
      } catch (error) {
        console.error('[Logonauta:Stockfish] Falló new Worker():', error);
        this.terminate();
        reject(error);
      }
    });

    return this.readyPromise;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private waitForReady(signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(createAbortError());
        return;
      }
      const worker = this.worker;
      if (!worker) {
        reject(new Error('Worker Stockfish no disponible.'));
        return;
      }

      const timeout = window.setTimeout(() => {
        cleanup();
        reject(new Error('Timeout esperando readyok de Stockfish.'));
      }, 5000);

      const onLine = (line: string) => {
        if (line === 'readyok') {
          cleanup();
          resolve();
        }
      };

      const onAbort = () => {
        cleanup();
        reject(createAbortError());
      };

      const cleanup = () => {
        window.clearTimeout(timeout);
        this.lineListeners.delete(onLine);
        signal?.removeEventListener('abort', onAbort);
      };

      this.lineListeners.add(onLine);
      signal?.addEventListener('abort', onAbort, { once: true });
      worker.postMessage('isready');
    });
  }

  private searchPosition(
    fen: string,
    options: { skillLevel: number; depth: number; movetime: number },
    signal?: AbortSignal
  ): Promise<SearchEvaluation> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(createAbortError());
        return;
      }

      const worker = this.worker;
      if (!worker) {
        reject(new Error('Worker Stockfish no disponible.'));
        return;
      }

      const sideToMove: PieceColor = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      let latestWhiteCp = 0;
      let latestMateIn: number | null = null;
      let settled = false;

      const timeout = window.setTimeout(() => {
        if (settled) return;
        worker.postMessage('stop');
      }, options.movetime + 4000);

      const onLine = (line: string) => {
        if (line.startsWith('info ')) {
          const mateMatch = line.match(/\bscore mate (-?\d+)\b/);
          if (mateMatch) {
            const rawMate = Number.parseInt(mateMatch[1], 10);
            const normalizedMate = sideToMove === 'w' ? rawMate : -rawMate;
            latestMateIn = normalizedMate;
            if (normalizedMate > 0) {
              latestWhiteCp = 10000 - normalizedMate * 10;
            } else if (normalizedMate < 0) {
              latestWhiteCp = -10000 - normalizedMate * 10;
            } else {
              latestWhiteCp = sideToMove === 'w' ? -10000 : 10000;
            }
          } else {
            const cpMatch = line.match(/\bscore cp (-?\d+)\b/);
            if (cpMatch) {
              const rawCp = Number.parseInt(cpMatch[1], 10);
              latestWhiteCp = sideToMove === 'w' ? rawCp : -rawCp;
              latestMateIn = null;
            }
          }
          return;
        }

        if (line.startsWith('bestmove ')) {
          settled = true;
          cleanup();
          const token = line.split(/\s+/)[1] ?? '';
          const bestMoveUci =
            token && token !== '(none)' ? token.toLowerCase() : null;
          resolve({
            bestMoveUci,
            whiteCp: latestWhiteCp,
            mateIn: latestMateIn,
          });
        }
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        worker.postMessage('stop');
        reject(createAbortError());
      };

      const cleanup = () => {
        window.clearTimeout(timeout);
        this.lineListeners.delete(onLine);
        signal?.removeEventListener('abort', onAbort);
      };

      this.lineListeners.add(onLine);
      signal?.addEventListener('abort', onAbort, { once: true });

      worker.postMessage(`position fen ${fen}`);
      worker.postMessage(`go depth ${options.depth} movetime ${options.movetime}`);
    });
  }

  private async configureSkillLevel(
    skillLevel: number,
    signal?: AbortSignal
  ): Promise<void> {
    const worker = this.worker;
    if (!worker) {
      throw new Error('Worker Stockfish no disponible.');
    }
    worker.postMessage(`setoption name Skill Level value ${skillLevel}`);
    await this.waitForReady(signal);
  }

  private async configureMultiPv(
    multiPv: number,
    signal?: AbortSignal
  ): Promise<void> {
    const worker = this.worker;
    if (!worker) {
      throw new Error('Worker Stockfish no disponible.');
    }
    worker.postMessage(`setoption name MultiPV value ${multiPv}`);
    await this.waitForReady(signal);
  }

  private searchMultiPvPosition(
    fen: string,
    options: { depth: number; movetime: number },
    signal?: AbortSignal
  ): Promise<{ bestMoveUci: string | null; lines: MultiPvLine[] }> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(createAbortError());
        return;
      }

      const worker = this.worker;
      if (!worker) {
        reject(new Error('Worker Stockfish no disponible.'));
        return;
      }

      const sideToMove: PieceColor = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      const linesByRank = new Map<number, MultiPvLine>();
      let settled = false;

      const timeout = window.setTimeout(() => {
        if (settled) return;
        worker.postMessage('stop');
      }, options.movetime + 4000);

      const onLine = (line: string) => {
        if (line.startsWith('info ') && line.includes(' pv ')) {
          const pvMatch = line.match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)/i);
          if (!pvMatch) return;

          const firstMoveUci = pvMatch[1].toLowerCase();
          const rankMatch = line.match(/\bmultipv\s+(\d+)\b/);
          const rank = rankMatch ? Number.parseInt(rankMatch[1], 10) : 1;

          let whiteCp = 0;
          let mateIn: number | null = null;
          const mateMatch = line.match(/\bscore mate (-?\d+)\b/);
          if (mateMatch) {
            const rawMate = Number.parseInt(mateMatch[1], 10);
            const normalizedMate = sideToMove === 'w' ? rawMate : -rawMate;
            mateIn = normalizedMate;
            if (normalizedMate > 0) {
              whiteCp = 10000 - normalizedMate * 10;
            } else if (normalizedMate < 0) {
              whiteCp = -10000 - normalizedMate * 10;
            } else {
              whiteCp = sideToMove === 'w' ? -10000 : 10000;
            }
          } else {
            const cpMatch = line.match(/\bscore cp (-?\d+)\b/);
            if (!cpMatch) return;
            const rawCp = Number.parseInt(cpMatch[1], 10);
            whiteCp = sideToMove === 'w' ? rawCp : -rawCp;
          }

          linesByRank.set(rank, { rank, firstMoveUci, whiteCp, mateIn });
          return;
        }

        if (line.startsWith('bestmove ')) {
          settled = true;
          cleanup();
          const token = line.split(/\s+/)[1] ?? '';
          const bestMoveUci =
            token && token !== '(none)' ? token.toLowerCase() : null;
          const lines = Array.from(linesByRank.values()).sort(
            (a, b) => a.rank - b.rank
          );
          resolve({ bestMoveUci, lines });
        }
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        worker.postMessage('stop');
        reject(createAbortError());
      };

      const cleanup = () => {
        window.clearTimeout(timeout);
        this.lineListeners.delete(onLine);
        signal?.removeEventListener('abort', onAbort);
      };

      this.lineListeners.add(onLine);
      signal?.addEventListener('abort', onAbort, { once: true });

      worker.postMessage(`position fen ${fen}`);
      worker.postMessage(
        `go depth ${options.depth} movetime ${options.movetime}`
      );
    });
  }

  async evaluateCandidateMove(
    fenBefore: string,
    candidate: { from: string; to: string; promotion?: PromotionPiece },
    signal?: AbortSignal
  ): Promise<CandidateMoveRiskAssessment> {
    const safeResult: CandidateMoveRiskAssessment = {
      isRisky: false,
      cpLoss: 0,
      allowsMate: false,
      bestReplyUci: null,
      acceptableReplies: [],
    };

    const probe = new Chess(fenBefore);
    let applied;
    try {
      applied = probe.move({
        from: candidate.from,
        to: candidate.to,
        promotion: candidate.promotion,
      });
    } catch {
      return safeResult;
    }

    if (!applied || probe.isGameOver()) {
      return safeResult;
    }

    const candidateUci = `${applied.from}${applied.to}${applied.promotion ?? ''}`;
    const fenAfter = probe.fen();

    return this.enqueue(async () => {
      if (signal?.aborted) throw createAbortError();

      try {
        await this.ensureReady();
        await this.configureSkillLevel(20, signal);
        await this.configureMultiPv(1, signal);

        const before = await this.searchPosition(
          fenBefore,
          {
            skillLevel: 20,
            depth: RISK_EVAL_DEPTH,
            movetime: RISK_BEFORE_MOVETIME_MS,
          },
          signal
        );

        if (before.bestMoveUci && before.bestMoveUci === candidateUci) {
          return safeResult;
        }

        await this.configureMultiPv(3, signal);
        const after = await this.searchMultiPvPosition(
          fenAfter,
          {
            depth: RISK_EVAL_DEPTH,
            movetime: RISK_AFTER_MOVETIME_MS,
          },
          signal
        );

        const topLine = after.lines[0];
        const bestReplyUci = topLine?.firstMoveUci ?? after.bestMoveUci;
        if (!topLine || !bestReplyUci) {
          return safeResult;
        }

        const cpLoss = Math.max(0, before.whiteCp - topLine.whiteCp);
        const allowsMate =
          topLine.mateIn !== null &&
          topLine.mateIn < 0 &&
          !(before.mateIn !== null && before.mateIn < 0);
        const missesMate =
          before.mateIn !== null &&
          before.mateIn > 0 &&
          !(topLine.mateIn !== null && topLine.mateIn > 0);

        const isRisky =
          cpLoss >= RISK_CP_LOSS_THRESHOLD || allowsMate || missesMate;

        if (!isRisky) {
          return {
            isRisky: false,
            cpLoss,
            allowsMate: false,
            bestReplyUci,
            acceptableReplies: [bestReplyUci],
          };
        }

        const topBlackCp = -topLine.whiteCp;
        const acceptableSet = new Set<string>([bestReplyUci]);
        for (const line of after.lines) {
          const lineBlackCp = -line.whiteCp;
          const withinMargin =
            topBlackCp - lineBlackCp <= RISK_EQUIVALENCE_CP_MARGIN;
          const bothForcedMateForBlack =
            allowsMate && line.mateIn !== null && line.mateIn < 0;
          if (withinMargin || bothForcedMateForBlack) {
            acceptableSet.add(line.firstMoveUci);
          }
        }

        return {
          isRisky: true,
          cpLoss,
          allowsMate,
          bestReplyUci,
          acceptableReplies: Array.from(acceptableSet),
        };
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          throw error;
        }
        console.warn(
          '[Logonauta:Stockfish] Falló evaluación de Alerta de riesgo:',
          error
        );
        return safeResult;
      } finally {
        if (this.worker && !signal?.aborted) {
          try {
            await this.configureMultiPv(1);
          } catch {
            // ignorar en limpieza
          }
        }
      }
    });
  }

  async computeMove(
    fen: string,
    difficulty: AiDifficulty,
    signal?: AbortSignal
  ): Promise<{ from: string; to: string; promotion?: PromotionPiece }> {
    const profile = DIFFICULTY_PROFILES[difficulty];

    return this.enqueue(async () => {
      if (signal?.aborted) throw createAbortError();

      try {
        await this.ensureReady();
        await this.configureSkillLevel(profile.skillLevel, signal);
        debugLog('Calculando jugada Stockfish:', { difficulty, profile, fen });
        const result = await this.searchPosition(fen, profile, signal);
        debugLog('Respuesta Stockfish:', result);
        if (result.bestMoveUci) {
          const parsed = parseUciMove(result.bestMoveUci);
          if (parsed) {
            return parsed;
          }
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          throw error;
        }
        console.warn(
          '[Logonauta:Stockfish] Falló cálculo en Worker, usando respaldo legal chess.js:',
          error
        );
        this.terminate();
      }

      if (signal?.aborted) throw createAbortError();
      const chess = new Chess(fen);
      const legal = chess.moves({ verbose: true });
      if (legal.length === 0) {
        throw new Error('NO_LEGAL_MOVES');
      }
      const fallback = legal[Math.floor(Math.random() * legal.length)];
      return {
        from: fallback.from,
        to: fallback.to,
        promotion: toPromotionPiece(fallback.promotion),
      };
    });
  }

  async analyzeGameMoves(
    moves: RecordedMove[],
    playerColor: PieceColor,
    onProgress: (completed: number, total: number) => void,
    signal?: AbortSignal
  ): Promise<CriticalMomentInput[]> {
    if (moves.length === 0) {
      return [];
    }

    return this.enqueue(async () => {
      if (signal?.aborted) throw createAbortError();
      await this.ensureReady();
      await this.configureSkillLevel(20, signal);

      const neededIndexSet = new Set<number>();
      for (let i = 0; i < moves.length; i += 1) {
        if (moves[i].color === playerColor) {
          neededIndexSet.add(i);
          neededIndexSet.add(i + 1);
        }
      }

      const neededIndices = Array.from(neededIndexSet).sort((a, b) => a - b);
      if (neededIndices.length === 0) {
        return [];
      }

      const evals = new Map<number, SearchEvaluation>();

      for (let step = 0; step < neededIndices.length; step += 1) {
        if (signal?.aborted) throw createAbortError();

        const posIndex = neededIndices[step];
        const fen =
          posIndex < moves.length
            ? moves[posIndex].fenBefore
            : moves[moves.length - 1].fenAfter;
        const probe = new Chess(fen);

        if (probe.isCheckmate()) {
          const whiteLost = probe.turn() === 'w';
          evals.set(posIndex, {
            bestMoveUci: null,
            whiteCp: whiteLost ? -10000 : 10000,
            mateIn: 0,
          });
        } else if (probe.isDraw() || probe.isStalemate()) {
          evals.set(posIndex, {
            bestMoveUci: null,
            whiteCp: 0,
            mateIn: null,
          });
        } else {
          const evaluation = await this.searchPosition(
            fen,
            {
              skillLevel: 20,
              depth: ANALYSIS_DEPTH,
              movetime: ANALYSIS_MOVETIME_MS,
            },
            signal
          );
          evals.set(posIndex, evaluation);
        }

        onProgress(step + 1, neededIndices.length);
      }

      const ownMoments: CriticalMomentInput[] = [];

      for (let i = 0; i < moves.length; i += 1) {
        const move = moves[i];
        if (move.color !== playerColor) {
          continue;
        }

        const before = evals.get(i);
        const after = evals.get(i + 1);
        if (!before || !after) continue;

        if (before.bestMoveUci && move.uci === before.bestMoveUci) {
          continue;
        }

        const beforeForMover =
          move.color === 'w' ? before.whiteCp : -before.whiteCp;
        const afterForMover =
          move.color === 'w' ? after.whiteCp : -after.whiteCp;
        const cpLoss = Math.max(0, beforeForMover - afterForMover);
        const severity = classifyLoss(cpLoss);

        if (!severity) continue;

        const playedInfo = describeMoveFromUci(move.fenBefore, move.uci);
        const bestInfo = describeMoveFromUci(move.fenBefore, before.bestMoveUci);
        if (!playedInfo || !bestInfo) continue;

        ownMoments.push({
          moveNumber: move.moveNumber,
          ply: move.ply,
          color: move.color,
          playedMove: playedInfo.san,
          pieceName: playedInfo.pieceName,
          from: playedInfo.from,
          to: playedInfo.to,
          bestMove: bestInfo.san,
          bestPieceName: bestInfo.pieceName,
          bestFrom: bestInfo.from,
          bestTo: bestInfo.to,
          cpLoss,
          severity,
          evalBefore: formatEvalLabel(before.whiteCp, before.mateIn),
          evalAfter: formatEvalLabel(after.whiteCp, after.mateIn),
        });
      }

      ownMoments.sort((a, b) => b.cpLoss - a.cpLoss);

      const selected: CriticalMomentInput[] = ownMoments.slice(0, 5);
      selected.sort((a, b) => a.ply - b.ply);
      return selected;
    });
  }

  terminate(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.readyPromise = null;
    this.lineListeners.clear();
  }
}
