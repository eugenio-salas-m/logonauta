import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import type {
  GameAnalysisMistake,
  GameAnalysisResult,
  LastMoveInfo,
  MistakeSeverity,
  PieceColor,
  PieceType,
  PromotionPiece,
  RecordedMove,
} from '../types/socket';
import { ChessBoard, type ChessBoardReplaySpec } from './ChessBoard';

export interface AnalysisProgressState {
  stage: 'stockfish' | 'gemini';
  completed: number;
  total: number;
}

interface AnalysisModalProps {
  isOpen: boolean;
  moves: RecordedMove[];
  playerColor: PieceColor;
  progress: AnalysisProgressState | null;
  result: GameAnalysisResult | null;
  usedFallback: boolean;
  error: string | null;
  onRetry: () => void;
  onClose: () => void;
}

const SEVERITY_BADGES: Record<
  MistakeSeverity,
  { label: string; className: string }
> = {
  inaccuracy: {
    label: 'Imprecisión',
    className: 'border-sky-500/40 bg-sky-950/50 text-sky-200',
  },
  mistake: {
    label: 'Error',
    className: 'border-amber-500/40 bg-amber-950/50 text-amber-200',
  },
  blunder: {
    label: 'Error grave',
    className: 'border-red-500/40 bg-red-950/50 text-red-200',
  },
};

function toPromotionPiece(value: string | undefined): PromotionPiece | undefined {
  const lower = value?.toLowerCase();
  if (lower === 'q' || lower === 'r' || lower === 'b' || lower === 'n') {
    return lower;
  }
  return undefined;
}

function extractPromotionFromSan(san: string): PromotionPiece | undefined {
  const match = san.match(/=([QRBN])/i);
  return toPromotionPiece(match?.[1]);
}

function resolveRecordedMove(
  mistake: GameAnalysisMistake,
  moves: RecordedMove[]
): RecordedMove | null {
  if (mistake.ply !== undefined) {
    const byPly = moves.find((m) => m.ply === mistake.ply);
    if (byPly) return byPly;
  }

  const byCoords = moves.find(
    (m) =>
      m.moveNumber === mistake.moveNumber &&
      m.uci.startsWith(`${mistake.from}${mistake.to}`)
  );
  if (byCoords) return byCoords;

  const bySan = moves.find(
    (m) =>
      m.moveNumber === mistake.moveNumber && m.san === mistake.playedMove
  );
  return bySan ?? null;
}

function buildReplayFromMove(
  fenBefore: string,
  from: string,
  to: string,
  sanHint: string,
  uciHint: string | undefined,
  triggerKey: number
): ChessBoardReplaySpec | null {
  try {
    const chess = new Chess(fenBefore);
    const promotionFromHints =
      toPromotionPiece(uciHint?.[4]) ?? extractPromotionFromSan(sanHint);

    let applied = null;
    try {
      applied = chess.move({
        from,
        to,
        promotion: promotionFromHints,
      });
    } catch {
      applied = null;
    }

    // Respaldo si es coronación sin sufijo explícito o notación SAN directa
    if (!applied) {
      try {
        applied = chess.move({ from, to, promotion: 'q' });
      } catch {
        applied = null;
      }
    }

    if (!applied && sanHint) {
      try {
        applied = chess.move(sanHint);
      } catch {
        applied = null;
      }
    }

    if (!applied) return null;

    const moveColor = applied.color as PieceColor;
    let castleRook: { from: string; to: string } | undefined;
    if (applied.isKingsideCastle()) {
      castleRook =
        moveColor === 'w'
          ? { from: 'h1', to: 'f1' }
          : { from: 'h8', to: 'f8' };
    } else if (applied.isQueensideCastle()) {
      castleRook =
        moveColor === 'w'
          ? { from: 'a1', to: 'd1' }
          : { from: 'a8', to: 'd8' };
    }

    const moveInfo: LastMoveInfo = {
      from: applied.from,
      to: applied.to,
      color: moveColor,
      piece: applied.piece as PieceType,
      promotion: toPromotionPiece(applied.promotion),
      castleRook,
    };

    return {
      fenBefore,
      fenAfter: chess.fen(),
      move: moveInfo,
      triggerKey,
    };
  } catch {
    return null;
  }
}

export function AnalysisModal({
  isOpen,
  moves,
  playerColor,
  progress,
  result,
  usedFallback,
  error,
  onRetry,
  onClose,
}: AnalysisModalProps) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [previewMode, setPreviewMode] = useState<'played' | 'best'>('played');
  const [replayTriggerKey, setReplayTriggerKey] = useState(0);
  const cardRefs = useRef<Record<number, HTMLDivElement | null>>({});

  function clearPreview() {
    setSelectedIndex(null);
    setPreviewMode('played');
    setReplayTriggerKey(0);
  }

  useEffect(() => {
    if (!isOpen) {
      clearPreview();
    }
  }, [isOpen]);

  useEffect(() => {
    clearPreview();
  }, [result]);

  useEffect(() => {
    if (selectedIndex === null) return;
    const rafId = window.requestAnimationFrame(() => {
      cardRefs.current[selectedIndex]?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [selectedIndex]);

  const selectedMistake =
    result && selectedIndex !== null
      ? (result.keyMistakes[selectedIndex] ?? null)
      : null;

  const selectedRecordedMove = useMemo(() => {
    if (!selectedMistake) return null;
    return resolveRecordedMove(selectedMistake, moves);
  }, [selectedMistake, moves]);

  const activeReplay = useMemo(() => {
    if (!selectedMistake || !selectedRecordedMove || replayTriggerKey === 0) {
      return null;
    }

    if (previewMode === 'best') {
      return buildReplayFromMove(
        selectedRecordedMove.fenBefore,
        selectedMistake.bestFrom,
        selectedMistake.bestTo,
        selectedMistake.bestMove,
        undefined,
        replayTriggerKey
      );
    }

    return buildReplayFromMove(
      selectedRecordedMove.fenBefore,
      selectedMistake.from,
      selectedMistake.to,
      selectedMistake.playedMove,
      selectedRecordedMove.uci,
      replayTriggerKey
    );
  }, [selectedMistake, selectedRecordedMove, previewMode, replayTriggerKey]);

  if (!isOpen) return null;

  const percent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  function handleSelectMistake(index: number) {
    if (selectedIndex === index) {
      clearPreview();
      return;
    }
    setSelectedIndex(index);
    setPreviewMode('played');
    setReplayTriggerKey((key) => key + 1);
  }

  function handleRepeatPlayed() {
    setPreviewMode('played');
    setReplayTriggerKey((key) => key + 1);
  }

  function handleToggleBestOption() {
    setPreviewMode((mode) => (mode === 'best' ? 'played' : 'best'));
    setReplayTriggerKey((key) => key + 1);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="analysis-modal-title"
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-6 py-4">
          <h2
            id="analysis-modal-title"
            className="text-base font-medium text-zinc-100"
          >
            Análisis de la partida
          </h2>
          {usedFallback && result && (
            <span className="rounded-md border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-300">
              Stockfish local
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {progress && (
            <div className="flex flex-col items-center gap-4 py-6 text-center">
              <p className="text-sm text-zinc-200">
                {progress.stage === 'stockfish'
                  ? `Evaluando jugadas con Stockfish (${progress.completed}/${progress.total})...`
                  : 'Generando diagnóstico pedagógico con IA...'}
              </p>

              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${
                    progress.stage === 'gemini'
                      ? 'w-full animate-pulse bg-sky-400'
                      : 'bg-zinc-200'
                  }`}
                  style={
                    progress.stage === 'stockfish'
                      ? { width: `${percent}%` }
                      : undefined
                  }
                />
              </div>

              <p className="text-xs text-zinc-500">
                El análisis corre en tu navegador y se borra al cerrar la sala.
              </p>
            </div>
          )}

          {!progress && error && (
            <div className="flex flex-col items-center gap-4 py-4 text-center">
              <p className="text-sm text-red-200">{error}</p>
              <button
                type="button"
                onClick={onRetry}
                className="rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white"
              >
                Reintentar
              </button>
            </div>
          )}

          {!progress && !error && result && (
            <div className="flex flex-col gap-5 text-sm">
              <section>
                <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                  Resumen
                </h3>
                <p className="mt-1.5 leading-relaxed text-zinc-200">
                  {result.summary}
                </p>
              </section>

              {result.weaknesses.length > 0 && (
                <section>
                  <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                    Puntos a mejorar
                  </h3>
                  <ul className="mt-2 space-y-1.5 text-zinc-300">
                    {result.weaknesses.map((item, idx) => (
                      <li key={idx} className="flex gap-2 leading-relaxed">
                        <span className="text-zinc-500">•</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                    Momentos críticos
                  </h3>
                  {result.keyMistakes.length > 0 && (
                    <span className="text-[11px] text-zinc-500">
                      Toca una tarjeta para ver la jugada en el tablero
                    </span>
                  )}
                </div>

                {result.keyMistakes.length === 0 ? (
                  <p className="mt-2 text-xs text-zinc-400">
                    No se detectaron imprecisiones ni errores relevantes en esta
                    partida.
                  </p>
                ) : (
                  <div className="mt-3 space-y-3">
                    {result.keyMistakes.map((mistake, idx) => {
                      const badge = SEVERITY_BADGES[mistake.severity];
                      const isSelected = selectedIndex === idx;
                      const canReplay = Boolean(
                        resolveRecordedMove(mistake, moves)
                      );
                      const isExpanded = isSelected && Boolean(activeReplay);

                      return (
                        <div
                          key={`${mistake.ply ?? mistake.moveNumber}-${idx}`}
                          ref={(el) => {
                            cardRefs.current[idx] = el;
                          }}
                          className={`overflow-hidden rounded-xl border transition ${
                            isSelected
                              ? 'border-sky-500/70 bg-sky-950/20'
                              : 'border-zinc-800 bg-zinc-950/75 hover:border-zinc-600 hover:bg-zinc-900/90'
                          }`}
                        >
                          <button
                            type="button"
                            disabled={!canReplay}
                            onClick={() => handleSelectMistake(idx)}
                            aria-expanded={isExpanded}
                            className="w-full p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400 disabled:cursor-default"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-2.5">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                {canReplay && (
                                  <svg
                                    viewBox="0 0 16 16"
                                    aria-hidden="true"
                                    className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
                                      isSelected
                                        ? 'rotate-90 text-sky-300'
                                        : 'text-zinc-500'
                                    }`}
                                    fill="currentColor"
                                  >
                                    <path d="M4.5 3.2v9.6L12.5 8 4.5 3.2z" />
                                  </svg>
                                )}
                                <span className="font-medium text-zinc-400">
                                  Jugada {mistake.moveNumber}
                                </span>
                                <span className="text-zinc-600">·</span>
                                <span className="font-semibold text-zinc-100">
                                  {mistake.pieceName}:{' '}
                                  <span className="font-mono text-zinc-200">
                                    {mistake.from} → {mistake.to}
                                  </span>
                                </span>
                              </div>

                              <span
                                className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            </div>

                            <div className="mt-3 space-y-2 text-xs leading-relaxed">
                              <p className="text-zinc-300">
                                <span className="font-medium text-zinc-400">
                                  Qué provocó / Riesgo:{' '}
                                </span>
                                {mistake.risk}
                              </p>

                              <p className="text-zinc-300">
                                <span className="font-medium text-emerald-300">
                                  Mejor opción ({mistake.bestPieceName}:{' '}
                                  <span className="font-mono">
                                    {mistake.bestFrom} → {mistake.bestTo}
                                  </span>
                                  ):{' '}
                                </span>
                                {mistake.betterOption}
                              </p>
                            </div>
                          </button>

                          {isExpanded && activeReplay && (
                            <div className="flex flex-col items-center gap-3 border-t border-sky-500/25 bg-zinc-950/90 px-4 py-3.5">
                              <div className="flex w-full flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="text-zinc-300">
                                  {previewMode === 'best' ? (
                                    <span className="font-medium text-emerald-300">
                                      Mejor opción ({mistake.bestPieceName}:{' '}
                                      <span className="font-mono">
                                        {mistake.bestFrom} → {mistake.bestTo}
                                      </span>
                                      )
                                    </span>
                                  ) : (
                                    <span className="font-medium text-zinc-100">
                                      Jugada hecha ({mistake.pieceName}:{' '}
                                      <span className="font-mono">
                                        {mistake.from} → {mistake.to}
                                      </span>
                                      )
                                    </span>
                                  )}
                                </span>

                                <button
                                  type="button"
                                  onClick={clearPreview}
                                  className="text-[11px] text-zinc-500 transition hover:text-zinc-300"
                                >
                                  Ocultar
                                </button>
                              </div>

                              <ChessBoard
                                fen={activeReplay.fenAfter}
                                playerColor={playerColor}
                                interactive={false}
                                replay={activeReplay}
                                className="max-w-[260px] sm:max-w-[290px]"
                              />

                              <div className="flex flex-wrap items-center justify-center gap-2">
                                <button
                                  type="button"
                                  onClick={handleRepeatPlayed}
                                  className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-800"
                                >
                                  Repetir
                                </button>
                                <button
                                  type="button"
                                  onClick={handleToggleBestOption}
                                  aria-pressed={previewMode === 'best'}
                                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                                    previewMode === 'best'
                                      ? 'border-emerald-500/70 bg-emerald-950/50 text-emerald-200 hover:bg-emerald-950/80'
                                      : 'border-zinc-700 text-zinc-200 hover:border-emerald-500/60 hover:text-emerald-200'
                                  }`}
                                >
                                  {previewMode === 'best'
                                    ? 'Ver jugada hecha'
                                    : 'Ver mejor opción'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        <div className="flex justify-end border-t border-zinc-800 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-700 px-4 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-800"
          >
            {progress ? 'Cancelar' : 'Cerrar'}
          </button>
        </div>
      </div>
    </div>
  );
}
