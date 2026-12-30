import { useEffect, useRef, useState } from 'react';
import type { ActiveSudokuSession } from '../hooks/useSudokuRoom';
import type { SudokuDifficulty } from '../types/socket';
import { InviteModal } from './InviteModal';
import { SudokuBoard } from './SudokuBoard';
import { SystemNotice } from './SystemNotice';

interface SudokuScreenProps {
  session: ActiveSudokuSession;
  systemNotice: string | null;
  inactivitySecondsLeft: number | null;
  isReconnecting: boolean;
  isOpponentReconnecting: boolean;
  isSubmitting: boolean;
  showInviteModal: boolean;
  onOpenInviteModal: () => void;
  onCloseInviteModal: () => void;
  onSetCell: (index: number, value: number) => void;
  onToggleNote: (index: number, digit: number) => void;
  onClearNotes: (index: number) => void;
  onCheckBoard: () => void;
  onStartNewSolo: (difficulty: SudokuDifficulty) => void;
  onRequestRematch: () => void;
  onExit: () => void;
}

const DIFFICULTY_LABELS: Record<SudokuDifficulty, string> = {
  easy: 'Fácil',
  medium: 'Medio',
  hard: 'Difícil',
};

function formatCountdown(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export function SudokuScreen({
  session,
  systemNotice,
  inactivitySecondsLeft,
  isReconnecting,
  isOpponentReconnecting,
  isSubmitting,
  showInviteModal,
  onOpenInviteModal,
  onCloseInviteModal,
  onSetCell,
  onToggleNote,
  onClearNotes,
  onCheckBoard,
  onStartNewSolo,
  onRequestRematch,
  onExit,
}: SudokuScreenProps) {
  const [confirmingExit, setConfirmingExit] = useState(false);
  const confirmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  const inviteUrl = session.roomId
    ? `${window.location.origin}/sudoku/${session.roomId}`
    : '';

  const showInviteLinkButton =
    session.mode === 'duel' &&
    session.role === 'host' &&
    session.status === 'waiting';

  const modeSummary =
    session.mode === 'solo'
      ? `Sudoku · Solitario (${DIFFICULTY_LABELS[session.difficulty]})`
      : `Sudoku · Duelo (${DIFFICULTY_LABELS[session.difficulty]})`;

  const activeNotice = isReconnecting
    ? {
        message: systemNotice ?? 'Conexión interrumpida. Reconectando...',
        tone: 'warning' as const,
      }
    : inactivitySecondsLeft !== null
      ? {
          message: `Sin actividad reciente. La sala se cerrará en ${formatCountdown(inactivitySecondsLeft)}.`,
          tone: 'warning' as const,
        }
      : systemNotice
        ? {
            message: systemNotice,
            tone: isOpponentReconnecting
              ? ('warning' as const)
              : ('info' as const),
          }
        : null;

  function resetConfirm() {
    setConfirmingExit(false);
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
  }

  function handleExitClick() {
    if (session.mode === 'solo' && session.status === 'finished') {
      onExit();
      return;
    }

    if (!confirmingExit) {
      setConfirmingExit(true);
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
      confirmTimerRef.current = window.setTimeout(() => {
        setConfirmingExit(false);
        confirmTimerRef.current = null;
      }, 4000);
      return;
    }

    resetConfirm();
    onExit();
  }

  const exitLabel = (() => {
    if (session.status === 'finished') {
      if (session.mode === 'solo') return 'Salir';
      return confirmingExit ? '¿Confirmar salida?' : 'Salir';
    }
    if (session.mode === 'solo') {
      return confirmingExit ? '¿Confirmar salida?' : 'Salir';
    }
    if (session.role === 'host') {
      return confirmingExit ? '¿Confirmar cierre?' : 'Terminar duelo';
    }
    return confirmingExit ? '¿Confirmar salida?' : 'Salir del duelo';
  })();

  const isBoardDisabled =
    session.status !== 'playing' || isReconnecting || !session.puzzle;

  return (
    <main className="flex min-h-full flex-col items-center justify-center bg-black px-4 py-6">
      <div className="flex w-full max-w-[min(92vw,460px)] flex-col items-center gap-4">
        <header className="flex w-full flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
          <div className="flex flex-wrap items-center gap-2 text-zinc-400">
            <span>{modeSummary}</span>
            {session.mode === 'duel' && session.round > 1 && (
              <span className="rounded-md border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[11px] text-zinc-300">
                Ronda {session.round}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {showInviteLinkButton && (
              <button
                type="button"
                onClick={onOpenInviteModal}
                className="rounded-lg border border-zinc-700 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-900"
              >
                Enlace
              </button>
            )}

            {session.mode === 'duel' && session.status !== 'waiting' && (
              <span className="rounded-md border border-zinc-800 bg-zinc-900/90 px-2.5 py-1 font-mono text-xs text-zinc-200">
                Rival: {session.opponentFilledCount}/81
              </span>
            )}

            {session.status !== 'waiting' && (
              <span className="font-mono text-xs text-zinc-400">
                Tú: {session.myFilledCount}/81
              </span>
            )}
          </div>
        </header>

        {activeNotice && (
          <SystemNotice
            message={activeNotice.message}
            tone={activeNotice.tone}
          />
        )}

        {session.mode === 'duel' &&
        session.status === 'waiting' &&
        !session.puzzle ? (
          <section className="flex w-full flex-col items-center gap-4 rounded-2xl border border-zinc-800 bg-zinc-950/80 px-6 py-10 text-center">
            <p className="text-sm text-zinc-200">
              Esperando a que tu oponente abra el enlace de invitación...
            </p>
            <p className="text-xs text-zinc-400">
              El tablero se generará y aparecerá al mismo tiempo para ambos en
              cuanto se conecte.
            </p>
            {showInviteLinkButton && (
              <button
                type="button"
                onClick={onOpenInviteModal}
                className="rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white"
              >
                Compartir enlace
              </button>
            )}
          </section>
        ) : session.puzzle ? (
          <SudokuBoard
            puzzle={session.puzzle}
            grid={session.grid}
            notes={session.notes}
            disabled={isBoardDisabled}
            isSubmitting={isSubmitting}
            onSetCell={onSetCell}
            onToggleNote={onToggleNote}
            onClearNotes={onClearNotes}
            onCheckBoard={onCheckBoard}
          />
        ) : null}

        <footer className="flex w-full flex-wrap items-center justify-end gap-2 pt-1">
          {session.mode === 'solo' && session.status === 'finished' && (
            <button
              type="button"
              onClick={() => onStartNewSolo(session.difficulty)}
              className="rounded-lg border border-sky-500/50 bg-sky-950/40 px-4 py-2 text-sm font-medium text-sky-100 transition hover:border-sky-400 hover:bg-sky-950/70"
            >
              Nueva partida
            </button>
          )}

          {session.mode === 'duel' && session.status === 'finished' && (
            <button
              type="button"
              onClick={onRequestRematch}
              disabled={session.rematchRequestedByMe || isReconnecting}
              className={`rounded-lg border px-4 py-2 text-sm font-medium transition disabled:cursor-default ${
                session.rematchRequestedByMe
                  ? 'border-zinc-700 bg-zinc-900 text-zinc-400'
                  : session.rematchRequestedByOpponent
                    ? 'border-sky-400 bg-sky-950/60 text-sky-100 hover:bg-sky-950/90'
                    : 'border-sky-500/50 bg-sky-950/40 text-sky-100 hover:border-sky-400 hover:bg-sky-950/70'
              }`}
            >
              {session.rematchRequestedByMe
                ? 'Esperando al rival…'
                : 'Revancha'}
            </button>
          )}

          <button
            type="button"
            onClick={handleExitClick}
            onBlur={resetConfirm}
            className={`rounded-lg border px-4 py-2 text-sm font-medium transition ${
              confirmingExit
                ? 'border-red-500/80 bg-red-950/60 text-red-100 hover:bg-red-950/80'
                : 'border-zinc-700 text-zinc-300 hover:border-red-500/60 hover:bg-red-950/30 hover:text-red-200'
            }`}
          >
            {exitLabel}
          </button>
        </footer>
      </div>

      {session.mode === 'duel' &&
        session.role === 'host' &&
        showInviteModal &&
        inviteUrl && (
          <InviteModal
            inviteUrl={inviteUrl}
            shareText="Únete a mi duelo de Sudoku"
            onClose={onCloseInviteModal}
          />
        )}
    </main>
  );
}
