import { useState } from 'react';
import type { SudokuDifficulty } from '../types/socket';

interface SudokuModeModalProps {
  isConnecting: boolean;
  onStartSolo: (difficulty: SudokuDifficulty) => void;
  onCreateDuel: (difficulty: SudokuDifficulty) => void;
  onClose: () => void;
}

type ModalStep = 'choose' | 'solo' | 'duel';

const DIFFICULTY_OPTIONS: Array<{ value: SudokuDifficulty; label: string }> = [
  { value: 'easy', label: 'Fácil' },
  { value: 'medium', label: 'Medio' },
  { value: 'hard', label: 'Difícil' },
];

export function SudokuModeModal({
  isConnecting,
  onStartSolo,
  onCreateDuel,
  onClose,
}: SudokuModeModalProps) {
  const [step, setStep] = useState<ModalStep>('choose');
  const [difficulty, setDifficulty] = useState<SudokuDifficulty>('medium');

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sudoku-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl">
        <div className="border-b border-zinc-800 px-6 py-4">
          <h2
            id="sudoku-modal-title"
            className="text-base font-medium text-zinc-100"
          >
            {step === 'choose'
              ? 'Sudoku'
              : step === 'solo'
                ? 'Sudoku · Modo Solitario'
                : 'Sudoku · Modo Duelo (1 vs 1)'}
          </h2>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {step === 'choose' && (
            <>
              <p className="text-center text-sm leading-relaxed text-zinc-200">
                ¿Deseas jugar en Modo Solitario o Modo Duelo?
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={() => setStep('solo')}
                  className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-4 py-4 text-left transition hover:border-sky-500/70 hover:bg-sky-950/20"
                >
                  <div className="text-sm font-medium text-zinc-100">
                    Modo Solitario
                  </div>
                  <div className="mt-1 text-xs text-zinc-400">
                    Juega al instante sin conexión
                  </div>
                </button>

                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={() => setStep('duel')}
                  className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-4 py-4 text-left transition hover:border-sky-500/70 hover:bg-sky-950/20"
                >
                  <div className="text-sm font-medium text-zinc-100">
                    Modo Duelo
                  </div>
                  <div className="mt-1 text-xs text-zinc-400">
                    1 vs 1 con enlace de invitación
                  </div>
                </button>
              </div>
            </>
          )}

          {step === 'solo' && (
            <fieldset disabled={isConnecting}>
              <legend className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                Elige dificultad
              </legend>
              <div className="mt-3 grid grid-cols-3 gap-2.5">
                {DIFFICULTY_OPTIONS.map(({ value, label }) => {
                  const checked = difficulty === value;
                  return (
                    <label
                      key={value}
                      className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-xs font-medium transition ${
                        checked
                          ? 'border-sky-500/70 bg-sky-950/30 text-zinc-100'
                          : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                      }`}
                    >
                      <input
                        type="radio"
                        name="sudoku-solo-difficulty"
                        value={value}
                        checked={checked}
                        onChange={() => setDifficulty(value)}
                        className="accent-zinc-100"
                      />
                      <span>{label}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}

          {step === 'duel' && (
            <div className="space-y-4 text-xs leading-relaxed text-zinc-300">
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-3">
                <div>
                  <h3 className="font-medium text-zinc-100">
                    ¿En qué consiste?
                  </h3>
                  <p className="mt-1 text-zinc-300">
                    Ambos jugadores reciben exactamente el mismo tablero al mismo
                    tiempo. Gana quien lo complete correctamente primero. Durante
                    la partida solo verás un indicador discreto del avance del
                    rival (ej. <span className="font-mono text-zinc-200">Rival: 28/81</span>), sin ver sus números.
                  </p>
                </div>

                <div>
                  <h3 className="font-medium text-zinc-100">
                    ¿Cómo proceder?
                  </h3>
                  <ol className="mt-1 list-decimal space-y-1 pl-4 text-zinc-300">
                    <li>
                      Elige dificultad (Fácil, Medio, Difícil) y pulsa «Crear
                      sala».
                    </li>
                    <li>Comparte el enlace de invitación con tu oponente.</li>
                    <li>
                      Espera a que tu oponente abra el enlace; la partida inicia
                      automáticamente para ambos.
                    </li>
                  </ol>
                </div>
              </div>

              <fieldset disabled={isConnecting}>
                <legend className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                  Dificultad del duelo
                </legend>
                <div className="mt-2.5 grid grid-cols-3 gap-2">
                  {DIFFICULTY_OPTIONS.map(({ value, label }) => {
                    const checked = difficulty === value;
                    return (
                      <label
                        key={value}
                        className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2.5 text-xs font-medium transition ${
                          checked
                            ? 'border-sky-500/70 bg-sky-950/30 text-zinc-100'
                            : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                        }`}
                      >
                        <input
                          type="radio"
                          name="sudoku-duel-difficulty"
                          value={value}
                          checked={checked}
                          onChange={() => setDifficulty(value)}
                          className="accent-zinc-100"
                        />
                        <span>{label}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-zinc-800 px-6 py-4">
          {step === 'choose' ? (
            <button
              type="button"
              onClick={onClose}
              disabled={isConnecting}
              className="rounded-lg border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-zinc-100 disabled:opacity-50"
            >
              Cancelar
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep('choose')}
                disabled={isConnecting}
                className="rounded-lg border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-zinc-100 disabled:opacity-50"
              >
                Volver
              </button>

              {step === 'solo' ? (
                <button
                  type="button"
                  onClick={() => onStartSolo(difficulty)}
                  className="rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white"
                >
                  Iniciar partida
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={() => onCreateDuel(difficulty)}
                  className="rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-60"
                >
                  {isConnecting ? 'Creando sala...' : 'Crear sala'}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
