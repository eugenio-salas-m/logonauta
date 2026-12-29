import { useState } from 'react';
import { THEMED_POSITIONS } from '../data/themedPositions';
import { unlockChessAudio } from '../services/chessAudio';
import type {
  AiDifficulty,
  GameMode,
  OpponentType,
  RoomCreatePayload,
} from '../types/socket';

interface NewGameModalProps {
  isConnecting: boolean;
  onStart: (options: RoomCreatePayload) => void;
  onClose: () => void;
}

const AI_DIFFICULTIES: Array<{ value: AiDifficulty; label: string }> = [
  { value: 'easy', label: 'Fácil' },
  { value: 'medium', label: 'Medio' },
  { value: 'hard', label: 'Difícil' },
];

export function NewGameModal({
  isConnecting,
  onStart,
  onClose,
}: NewGameModalProps) {
  const [opponentType, setOpponentType] = useState<OpponentType>('human');
  const [aiDifficulty, setAiDifficulty] = useState<AiDifficulty>('medium');
  const [gameMode, setGameMode] = useState<GameMode>('normal');
  const [selectedPositionId, setSelectedPositionId] = useState<string>(
    THEMED_POSITIONS[0].id
  );

  function handleConfirm() {
    unlockChessAudio();

    const payload: RoomCreatePayload = {
      opponentType,
      gameMode,
    };

    if (opponentType === 'ai') {
      payload.aiDifficulty = aiDifficulty;
    }

    if (gameMode === 'short_challenge') {
      const chosen =
        THEMED_POSITIONS.find((pos) => pos.id === selectedPositionId) ??
        THEMED_POSITIONS[0];
      payload.positionId = chosen.id;
      payload.initialFen = chosen.fen;
    }

    onStart(payload);
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-game-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl">
        <div className="border-b border-zinc-800 px-6 py-4">
          <h2
            id="new-game-modal-title"
            className="text-base font-medium text-zinc-100"
          >
            Nueva partida
          </h2>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <section aria-label="Tipo de oponente">
            <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">
              Tipo de oponente
            </h3>
            <div className="mt-2.5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isConnecting}
                onClick={() => setOpponentType('human')}
                aria-pressed={opponentType === 'human'}
                className={`rounded-xl border px-3.5 py-3 text-left transition ${
                  opponentType === 'human'
                    ? 'border-sky-500/70 bg-sky-950/30 text-zinc-100'
                    : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                }`}
              >
                <div className="text-sm font-medium">1 vs 1</div>
                <div className="mt-0.5 text-[11px] text-zinc-400">
                  Comparte un enlace
                </div>
              </button>

              <button
                type="button"
                disabled={isConnecting}
                onClick={() => setOpponentType('ai')}
                aria-pressed={opponentType === 'ai'}
                className={`rounded-xl border px-3.5 py-3 text-left transition ${
                  opponentType === 'ai'
                    ? 'border-sky-500/70 bg-sky-950/30 text-zinc-100'
                    : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                }`}
              >
                <div className="text-sm font-medium">Agente IA</div>
                <div className="mt-0.5 text-[11px] text-zinc-400">
                  Motor Stockfish
                </div>
              </button>
            </div>

            {opponentType === 'ai' && (
              <fieldset
                disabled={isConnecting}
                className="mt-3 rounded-xl border border-zinc-800/90 bg-zinc-950/60 p-3"
              >
                <legend className="px-1 text-[11px] font-medium text-zinc-400">
                  Nivel de dificultad
                </legend>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {AI_DIFFICULTIES.map(({ value, label }) => {
                    const checked = aiDifficulty === value;
                    return (
                      <label
                        key={value}
                        className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition ${
                          checked
                            ? 'border-zinc-300 bg-zinc-800 text-zinc-100'
                            : 'border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                        }`}
                      >
                        <input
                          type="radio"
                          name="new-game-ai-difficulty"
                          value={value}
                          checked={checked}
                          onChange={() => setAiDifficulty(value)}
                          className="accent-zinc-100"
                        />
                        <span>{label}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
          </section>

          <section aria-label="Modo de juego">
            <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">
              Modo de juego
            </h3>
            <div className="mt-2.5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isConnecting}
                onClick={() => setGameMode('normal')}
                aria-pressed={gameMode === 'normal'}
                className={`rounded-xl border px-3.5 py-3 text-left transition ${
                  gameMode === 'normal'
                    ? 'border-sky-500/70 bg-sky-950/30 text-zinc-100'
                    : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                }`}
              >
                <div className="text-sm font-medium">Normal</div>
                <div className="mt-0.5 text-[11px] text-zinc-400">
                  Posición estándar
                </div>
              </button>

              <button
                type="button"
                disabled={isConnecting}
                onClick={() => setGameMode('short_challenge')}
                aria-pressed={gameMode === 'short_challenge'}
                className={`rounded-xl border px-3.5 py-3 text-left transition ${
                  gameMode === 'short_challenge'
                    ? 'border-sky-500/70 bg-sky-950/30 text-zinc-100'
                    : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                }`}
              >
                <div className="text-sm font-medium">Reto corto</div>
                <div className="mt-0.5 text-[11px] text-zinc-400">
                  Posición temática
                </div>
              </button>
            </div>

            {gameMode === 'short_challenge' && (
              <div className="mt-3 space-y-2">
                {THEMED_POSITIONS.map((position) => {
                  const selected = selectedPositionId === position.id;
                  return (
                    <button
                      key={position.id}
                      type="button"
                      disabled={isConnecting}
                      onClick={() => setSelectedPositionId(position.id)}
                      aria-pressed={selected}
                      className={`w-full rounded-xl border px-3.5 py-2.5 text-left transition ${
                        selected
                          ? 'border-zinc-300 bg-zinc-800/90 text-zinc-100'
                          : 'border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-600 hover:bg-zinc-900'
                      }`}
                    >
                      <div className="text-xs font-medium text-zinc-100">
                        {position.title}
                      </div>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                        {position.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-zinc-800 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={isConnecting}
            className="rounded-lg border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-zinc-100 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isConnecting}
            className="rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-60"
          >
            {isConnecting ? 'Iniciando...' : 'Iniciar partida'}
          </button>
        </div>
      </div>
    </div>
  );
}
