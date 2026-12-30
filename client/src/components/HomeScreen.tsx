import { useState } from 'react';
import { unlockChessAudio } from '../services/chessAudio';
import { unlockMatrixAudio } from '../services/matrixAudio';
import type { RoomCreatePayload, SudokuDifficulty } from '../types/socket';
import { ChessPieceSvg } from './ChessPieceSvg';
import { NewGameModal } from './NewGameModal';
import { SudokuModeModal } from './SudokuModeModal';
import { SystemNotice } from './SystemNotice';

type ModuleId = 'jugar' | 'leer' | 'aprender' | 'crear' | 'ensenar';

const MODULES: Array<{ id: ModuleId; label: string }> = [
  { id: 'jugar', label: 'Jugar' },
  { id: 'leer', label: 'Leer' },
  { id: 'aprender', label: 'Aprender' },
  { id: 'crear', label: 'Crear' },
  { id: 'ensenar', label: 'Enseñar' },
];

interface HomeScreenProps {
  isConnecting: boolean;
  systemNotice: string | null;
  onCreateRoom: (options: RoomCreatePayload) => void;
  onStartSudokuSolo: (difficulty: SudokuDifficulty) => void;
  onCreateSudokuDuel: (difficulty: SudokuDifficulty) => void;
  onStartMemoryMatrix: () => void;
}

function MatrixIconSvg({ className = 'h-14 w-14' }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect x="8" y="8" width="13" height="13" rx="3" fill="#334155" />
      <rect x="25.5" y="8" width="13" height="13" rx="3" fill="#FBBF24" />
      <rect x="43" y="8" width="13" height="13" rx="3" fill="#334155" />
      <rect x="8" y="25.5" width="13" height="13" rx="3" fill="#FBBF24" />
      <rect x="25.5" y="25.5" width="13" height="13" rx="3" fill="#334155" />
      <rect x="43" y="25.5" width="13" height="13" rx="3" fill="#FBBF24" />
      <rect x="8" y="43" width="13" height="13" rx="3" fill="#334155" />
      <rect x="25.5" y="43" width="13" height="13" rx="3" fill="#334155" />
      <rect x="43" y="43" width="13" height="13" rx="3" fill="#FBBF24" />
    </svg>
  );
}

function SudokuIconSvg({ className = 'h-14 w-14' }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="8"
        y="8"
        width="48"
        height="48"
        rx="6"
        stroke="#F8FAFC"
        strokeWidth="3"
      />
      <line x1="24" y1="8" x2="24" y2="56" stroke="#F8FAFC" strokeWidth="2.5" />
      <line x1="40" y1="8" x2="40" y2="56" stroke="#F8FAFC" strokeWidth="2.5" />
      <line x1="8" y1="24" x2="56" y2="24" stroke="#F8FAFC" strokeWidth="2.5" />
      <line x1="8" y1="40" x2="56" y2="40" stroke="#F8FAFC" strokeWidth="2.5" />
      <text
        x="16"
        y="20"
        textAnchor="middle"
        fill="#F8FAFC"
        fontSize="11"
        fontWeight="600"
        fontFamily="system-ui, sans-serif"
      >
        9
      </text>
      <text
        x="32"
        y="36"
        textAnchor="middle"
        fill="#38BDF8"
        fontSize="11"
        fontWeight="600"
        fontFamily="system-ui, sans-serif"
      >
        5
      </text>
      <text
        x="48"
        y="52"
        textAnchor="middle"
        fill="#F8FAFC"
        fontSize="11"
        fontWeight="600"
        fontFamily="system-ui, sans-serif"
      >
        1
      </text>
    </svg>
  );
}

export function HomeScreen({
  isConnecting,
  systemNotice,
  onCreateRoom,
  onStartSudokuSolo,
  onCreateSudokuDuel,
  onStartMemoryMatrix,
}: HomeScreenProps) {
  const [activeModule, setActiveModule] = useState<ModuleId | null>(null);
  const [showNewGameModal, setShowNewGameModal] = useState(false);
  const [showSudokuModal, setShowSudokuModal] = useState(false);

  function handleOpenChessSetup() {
    unlockChessAudio();
    setShowNewGameModal(true);
  }

  function handleBackToHome() {
    setShowNewGameModal(false);
    setShowSudokuModal(false);
    setActiveModule(null);
  }

  if (activeModule === 'jugar') {
    const chessLabel = isConnecting ? 'Conectando...' : 'Ajedrez';
    const sudokuLabel = 'Sudoku';
    const matrixLabel = 'Memory Matrix';

    return (
      <main className="home-enter flex min-h-full flex-col items-center justify-center bg-black px-5 py-8">
        <div className="flex w-full max-w-md flex-col items-center gap-10">
          <div className="flex w-full items-center justify-start">
            <button
              type="button"
              onClick={handleBackToHome}
              disabled={isConnecting}
              className="rounded-lg px-3 py-2 text-base font-medium text-zinc-400 transition hover:bg-zinc-900 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:opacity-50 sm:text-lg"
            >
              ← Volver
            </button>
          </div>

          {systemNotice && <SystemNotice message={systemNotice} />}

          <div className="flex flex-wrap items-center justify-center gap-8">
            <div className="flex flex-col items-center gap-3">
              <button
                type="button"
                onClick={handleOpenChessSetup}
                disabled={isConnecting}
                aria-label={chessLabel}
                title={chessLabel}
                className="group flex h-28 w-28 items-center justify-center rounded-2xl border border-zinc-700/80 bg-slate-900 shadow-xl transition hover:border-zinc-400 hover:bg-slate-800 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <ChessPieceSvg
                  type="n"
                  color="w"
                  className={`h-16 w-16 transition-transform group-hover:scale-105 ${
                    isConnecting ? 'animate-pulse' : ''
                  }`}
                />
              </button>
              <span className="text-base font-medium tracking-wide text-zinc-200 sm:text-lg">
                {chessLabel}
              </span>
            </div>

            <div className="flex flex-col items-center gap-3">
              <button
                type="button"
                onClick={() => setShowSudokuModal(true)}
                disabled={isConnecting}
                aria-label={sudokuLabel}
                title={sudokuLabel}
                className="group flex h-28 w-28 items-center justify-center rounded-2xl border border-zinc-700/80 bg-slate-900 shadow-xl transition hover:border-zinc-400 hover:bg-slate-800 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <SudokuIconSvg className="h-14 w-14 transition-transform group-hover:scale-105" />
              </button>
              <span className="text-base font-medium tracking-wide text-zinc-200 sm:text-lg">
                {sudokuLabel}
              </span>
            </div>

            <div className="flex flex-col items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  unlockMatrixAudio();
                  onStartMemoryMatrix();
                }}
                disabled={isConnecting}
                aria-label={matrixLabel}
                title={matrixLabel}
                className="group flex h-28 w-28 items-center justify-center rounded-2xl border border-zinc-700/80 bg-slate-900 shadow-xl transition hover:border-zinc-400 hover:bg-slate-800 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <MatrixIconSvg className="h-14 w-14 transition-transform group-hover:scale-105" />
              </button>
              <span className="text-base font-medium tracking-wide text-zinc-200 sm:text-lg">
                {matrixLabel}
              </span>
            </div>
          </div>
        </div>

        {showNewGameModal && (
          <NewGameModal
            isConnecting={isConnecting}
            onStart={(options) => onCreateRoom(options)}
            onClose={() => setShowNewGameModal(false)}
          />
        )}

        {showSudokuModal && (
          <SudokuModeModal
            isConnecting={isConnecting}
            onStartSolo={(difficulty) => {
              setShowSudokuModal(false);
              onStartSudokuSolo(difficulty);
            }}
            onCreateDuel={(difficulty) => {
              onCreateSudokuDuel(difficulty);
            }}
            onClose={() => setShowSudokuModal(false)}
          />
        )}
      </main>
    );
  }

  if (activeModule !== null) {
    return (
      <main className="home-enter flex min-h-full flex-col items-center justify-center bg-black px-5 py-8">
        <div className="flex w-full max-w-sm flex-col items-center gap-12">
          <div className="flex w-full items-center justify-start">
            <button
              type="button"
              onClick={handleBackToHome}
              className="rounded-lg px-3 py-2 text-base font-medium text-zinc-400 transition hover:bg-zinc-900 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 sm:text-lg"
            >
              ← Volver
            </button>
          </div>

          <p className="text-center text-2xl font-medium tracking-wide text-zinc-300 sm:text-3xl">
            Prontamente
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="home-enter flex min-h-full flex-col items-center justify-center bg-black px-5 py-8">
      <div className="flex w-full max-w-2xl flex-col items-center gap-8">
        {systemNotice && <SystemNotice message={systemNotice} />}

        <h1 className="text-center text-2xl font-medium tracking-wide text-zinc-100 sm:text-3xl">
          ¿Qué quieres hacer?
        </h1>

        <nav
          aria-label="Módulos de Logonauta"
          className="flex w-full max-w-xs flex-col items-stretch gap-3.5 sm:max-w-2xl sm:flex-row sm:flex-wrap sm:items-center sm:justify-center sm:gap-4"
        >
          {MODULES.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveModule(id)}
              disabled={isConnecting}
              className="flex h-16 w-full items-center justify-center rounded-2xl border border-zinc-700/80 bg-slate-900 px-5 text-lg font-medium tracking-wide text-zinc-100 shadow-xl transition hover:border-zinc-400 hover:bg-slate-800 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-60 sm:h-24 sm:w-36 sm:text-xl"
            >
              {label}
            </button>
          ))}
        </nav>
      </div>
    </main>
  );
}
