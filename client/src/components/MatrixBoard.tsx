import type { PointerEvent as ReactPointerEvent } from 'react';

export type MatrixPhase =
  | 'entering'
  | 'positioning'
  | 'showing'
  | 'input'
  | 'review'
  | 'exiting'
  | 'summary';

interface MatrixBoardProps {
  roundKey: number;
  rows: number;
  cols: number;
  showDurationMs: number;
  phase: Exclude<MatrixPhase, 'summary'>;
  targets: readonly number[];
  selected: readonly number[];
  onSelectCell: (index: number) => void;
}

export function MatrixBoard({
  roundKey,
  rows,
  cols,
  showDurationMs,
  phase,
  targets,
  selected,
  onSelectCell,
}: MatrixBoardProps) {
  const totalCells = rows * cols;
  const targetSet = new Set(targets);
  const selectedSet = new Set(selected);
  const isInputActive = phase === 'input';

  const containerAnimClass =
    phase === 'entering'
      ? 'matrix-slide-in'
      : phase === 'exiting'
        ? 'matrix-slide-out'
        : '';

  const gapClass = rows >= 7 ? 'gap-1.5 sm:gap-2' : 'gap-2 sm:gap-2.5';

  function handleCellPointerDown(
    event: ReactPointerEvent<HTMLButtonElement>,
    idx: number
  ) {
    if (!isInputActive) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (selectedSet.has(idx)) return;
    onSelectCell(idx);
  }

  return (
    <div
      key={roundKey}
      className={`w-full overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 p-3 shadow-2xl sm:p-4 ${containerAnimClass}`}
      style={{
        maxWidth: `min(90vw, 440px, calc(60vh * ${cols} / ${rows}))`,
      }}
    >
      <div
        role="grid"
        aria-label={`Tablero Memory Matrix de ${rows} por ${cols}`}
        className={`grid w-full select-none ${gapClass}`}
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          aspectRatio: `${cols} / ${rows}`,
        }}
      >
        {Array.from({ length: totalCells }, (_, idx) => {
          const isTarget = targetSet.has(idx);
          const isSelected = selectedSet.has(idx);
          const showPattern = phase === 'showing' && isTarget;
          const showReviewCorrect = phase === 'review' && isSelected && isTarget;
          const showReviewWrong = phase === 'review' && isSelected && !isTarget;
          const showReviewMissed = phase === 'review' && !isSelected && isTarget;
          const showInputSelected = phase === 'input' && isSelected;

          return (
            <button
              key={idx}
              type="button"
              role="gridcell"
              aria-label={`Casilla ${idx + 1}`}
              aria-pressed={isSelected}
              disabled={!isInputActive || isSelected}
              onPointerDown={(event) => handleCellPointerDown(event, idx)}
              style={{ touchAction: 'manipulation' }}
              className={`relative overflow-hidden rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                showInputSelected
                  ? 'border-sky-400/80 bg-sky-500/35'
                  : isInputActive
                    ? 'cursor-pointer border-zinc-800 bg-zinc-900 hover:border-zinc-600 hover:bg-zinc-800/90 active:scale-[0.96]'
                    : 'cursor-default border-zinc-800/90 bg-zinc-900/90'
              }`}
            >
              {showPattern && (
                <div
                  aria-hidden="true"
                  style={{ animationDuration: `${showDurationMs}ms` }}
                  className="matrix-tile-pattern pointer-events-none absolute inset-0 rounded-[7px] bg-amber-400 shadow-[0_0_16px_rgba(251,191,36,0.45)]"
                />
              )}

              {showReviewCorrect && (
                <div
                  aria-hidden="true"
                  className="matrix-tile-review pointer-events-none absolute inset-0 rounded-[7px] bg-emerald-500 shadow-[0_0_14px_rgba(16,185,129,0.45)]"
                />
              )}

              {showReviewWrong && (
                <div
                  aria-hidden="true"
                  className="matrix-tile-review pointer-events-none absolute inset-0 rounded-[7px] bg-red-500 shadow-[0_0_14px_rgba(239,68,68,0.45)]"
                />
              )}

              {showReviewMissed && (
                <div
                  aria-hidden="true"
                  className="matrix-tile-review pointer-events-none absolute inset-0 rounded-[7px] bg-amber-400 shadow-[0_0_14px_rgba(251,191,36,0.45)]"
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
