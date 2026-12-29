import { useState } from 'react';
import { unlockChessAudio } from '../services/chessAudio';
import type { RoomCreatePayload } from '../types/socket';
import { ChessPieceSvg } from './ChessPieceSvg';
import { NewGameModal } from './NewGameModal';
import { SystemNotice } from './SystemNotice';

interface HomeScreenProps {
  isConnecting: boolean;
  systemNotice: string | null;
  onCreateRoom: (options: RoomCreatePayload) => void;
}

export function HomeScreen({
  isConnecting,
  systemNotice,
  onCreateRoom,
}: HomeScreenProps) {
  const [showNewGameModal, setShowNewGameModal] = useState(false);
  const actionLabel = isConnecting ? 'Conectando...' : 'Jugar';

  function handleOpenSetup() {
    unlockChessAudio();
    setShowNewGameModal(true);
  }

  return (
    <main className="flex min-h-full flex-col items-center justify-center px-4 py-8">
      <div className="flex w-full max-w-sm flex-col items-center gap-6">
        {systemNotice && <SystemNotice message={systemNotice} />}

        <button
          type="button"
          onClick={handleOpenSetup}
          disabled={isConnecting}
          aria-label={actionLabel}
          title={actionLabel}
          className="group flex h-24 w-24 items-center justify-center rounded-2xl border border-zinc-700/80 bg-slate-900 shadow-xl transition hover:border-zinc-400 hover:bg-slate-800 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <ChessPieceSvg
            type="n"
            color="w"
            className={`h-14 w-14 transition-transform group-hover:scale-105 ${
              isConnecting ? 'animate-pulse' : ''
            }`}
          />
          <span className="sr-only">{actionLabel}</span>
        </button>
      </div>

      {showNewGameModal && (
        <NewGameModal
          isConnecting={isConnecting}
          onStart={(options) => onCreateRoom(options)}
          onClose={() => setShowNewGameModal(false)}
        />
      )}
    </main>
  );
}
