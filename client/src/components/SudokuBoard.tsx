import { useCallback, useEffect, useState } from 'react';

interface SudokuBoardProps {
  puzzle: number[];
  grid: number[];
  notes: number[][];
  disabled: boolean;
  isSubmitting: boolean;
  onSetCell: (index: number, value: number) => void;
  onToggleNote: (index: number, digit: number) => void;
  onClearNotes: (index: number) => void;
  onCheckBoard: () => void;
}

const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export function SudokuBoard({
  puzzle,
  grid,
  notes,
  disabled,
  isSubmitting,
  onSetCell,
  onToggleNote,
  onClearNotes,
  onCheckBoard,
}: SudokuBoardProps) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [notesMode, setNotesMode] = useState(false);

  const handleDigitInput = useCallback(
    (digit: number) => {
      if (disabled || selectedIndex === null) return;
      if (puzzle[selectedIndex] !== 0) return;

      if (notesMode) {
        if (grid[selectedIndex] !== 0) {
          onSetCell(selectedIndex, 0);
        }
        onToggleNote(selectedIndex, digit);
      } else {
        onSetCell(selectedIndex, digit);
      }
    },
    [disabled, grid, notesMode, onSetCell, onToggleNote, puzzle, selectedIndex]
  );

  const handleErase = useCallback(() => {
    if (disabled || selectedIndex === null) return;
    if (puzzle[selectedIndex] !== 0) return;

    if (grid[selectedIndex] !== 0) {
      onSetCell(selectedIndex, 0);
    } else {
      onClearNotes(selectedIndex);
    }
  }, [disabled, grid, onClearNotes, onSetCell, puzzle, selectedIndex]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (disabled) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key >= '1' && event.key <= '9') {
        event.preventDefault();
        handleDigitInput(Number.parseInt(event.key, 10));
        return;
      }

      if (
        event.key === 'Backspace' ||
        event.key === 'Delete' ||
        event.key === '0'
      ) {
        event.preventDefault();
        handleErase();
        return;
      }

      if (event.key === 'n' || event.key === 'N') {
        event.preventDefault();
        setNotesMode((current) => !current);
        return;
      }

      if (
        event.key === 'ArrowUp' ||
        event.key === 'ArrowDown' ||
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight'
      ) {
        event.preventDefault();
        setSelectedIndex((prev) => {
          if (prev === null) return 0;
          const row = Math.floor(prev / 9);
          const col = prev % 9;
          if (event.key === 'ArrowUp') return ((row + 8) % 9) * 9 + col;
          if (event.key === 'ArrowDown') return ((row + 1) % 9) * 9 + col;
          if (event.key === 'ArrowLeft') return row * 9 + ((col + 8) % 9);
          return row * 9 + ((col + 1) % 9);
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [disabled, handleDigitInput, handleErase]);

  return (
    <div className="flex w-full max-w-[min(92vw,460px)] flex-col items-center gap-4">
      <div
        role="grid"
        aria-label="Tablero de Sudoku 9 por 9"
        className="grid aspect-square w-full select-none grid-cols-9 grid-rows-9 overflow-hidden rounded-xl border-2 border-zinc-400/80 bg-zinc-950 shadow-2xl"
      >
        {grid.map((value, idx) => {
          const row = Math.floor(idx / 9);
          const col = idx % 9;
          const isFixed = puzzle[idx] !== 0;
          const isSelected = selectedIndex === idx;
          const cellNotes = notes[idx] ?? [];

          const rightBorder =
            col === 8
              ? ''
              : col === 2 || col === 5
                ? 'border-r-2 border-r-zinc-400/80'
                : 'border-r border-r-zinc-800';
          const bottomBorder =
            row === 8
              ? ''
              : row === 2 || row === 5
                ? 'border-b-2 border-b-zinc-400/80'
                : 'border-b border-b-zinc-800';

          return (
            <button
              key={idx}
              type="button"
              role="gridcell"
              aria-label={`Fila ${row + 1}, columna ${col + 1}${
                value !== 0 ? `, valor ${value}` : ', vacía'
              }`}
              aria-selected={isSelected}
              onClick={() => setSelectedIndex(idx)}
              className={`relative flex items-center justify-center transition-colors focus:outline-none ${rightBorder} ${bottomBorder} ${
                isSelected
                  ? 'bg-sky-950/40 ring-2 ring-inset ring-sky-400/90'
                  : isFixed
                    ? 'bg-zinc-900/55 hover:bg-zinc-900/80'
                    : 'bg-zinc-950 hover:bg-zinc-900/60'
              }`}
            >
              {value !== 0 ? (
                <span
                  className={`text-lg leading-none sm:text-2xl ${
                    isFixed
                      ? 'font-semibold text-zinc-100'
                      : 'font-normal text-sky-300'
                  }`}
                >
                  {value}
                </span>
              ) : cellNotes.length > 0 ? (
                <div className="grid h-full w-full grid-cols-3 grid-rows-3 p-0.5 text-[9px] leading-none text-zinc-400 sm:text-[10px]">
                  {DIGITS.map((d) => (
                    <span
                      key={d}
                      className="flex items-center justify-center"
                    >
                      {cellNotes.includes(d) ? d : ''}
                    </span>
                  ))}
                </div>
              ) : null}
            </button>
          );
        })}
      </div>

      {!disabled && (
        <div className="flex w-full flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setNotesMode((current) => !current)}
              aria-pressed={notesMode}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                notesMode
                  ? 'border-sky-400/80 bg-sky-950/50 text-sky-100'
                  : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600 hover:text-zinc-100'
              }`}
            >
              Notas / Lápiz {notesMode ? '· Activo' : ''}
            </button>

            <button
              type="button"
              onClick={onCheckBoard}
              disabled={isSubmitting}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-800 disabled:opacity-50"
            >
              {isSubmitting ? 'Comprobando...' : 'Comprobar'}
            </button>
          </div>

          <div className="grid grid-cols-5 gap-2">
            {DIGITS.map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleDigitInput(digit)}
                className="flex h-11 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 text-base font-medium text-zinc-100 transition hover:border-zinc-500 hover:bg-zinc-800 active:scale-[0.97] sm:h-12 sm:text-lg"
              >
                {digit}
              </button>
            ))}

            <button
              type="button"
              onClick={handleErase}
              className="flex h-11 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 text-xs font-medium text-zinc-300 transition hover:border-zinc-500 hover:bg-zinc-900 hover:text-zinc-100 active:scale-[0.97] sm:h-12"
            >
              Borrar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
