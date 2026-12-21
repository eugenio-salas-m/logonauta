import { useEffect, useRef, useState } from 'react';
import type {
  GameStatePayload,
  PieceColor,
  PlayerRole,
  PromotionPiece,
} from '../types/socket';
import { ChessBoard } from './ChessBoard';
import { InviteModal } from './InviteModal';
import { SystemNotice } from './SystemNotice';

interface GameScreenProps {
  roomId: string;
  role: PlayerRole;
  color: PieceColor;
  gameState: GameStatePayload;
  systemNotice: string | null;
  inactivitySecondsLeft: number | null;
  isReconnecting: boolean;
  isOpponentReconnecting: boolean;
  showInviteModal: boolean;
  onOpenInviteModal: () => void;
  onCloseInviteModal: () => void;
  onMove: (from: string, to: string, promotion?: PromotionPiece) => void;
  onEndGame: () => void;
  onLeaveGame: () => void;
}

function formatCountdown(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export function GameScreen({
  roomId,
  role,
  color,
  gameState,
  systemNotice,
  inactivitySecondsLeft,
  isReconnecting,
  isOpponentReconnecting,
  showInviteModal,
  onOpenInviteModal,
  onCloseInviteModal,
  onMove,
  onEndGame,
  onLeaveGame,
}: GameScreenProps) {
  const [confirmingExit, setConfirmingExit] = useState(false);
  const confirmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  const inviteUrl = `${window.location.origin}/sala/${roomId}`;
  const canMove =
    !isReconnecting &&
    !isOpponentReconnecting &&
    gameState.status === 'playing' &&
    gameState.turn === color;

  const turnLabel = (() => {
    if (isReconnecting) return 'Reconectando...';
    if (isOpponentReconnecting) return 'Esperando reconexión';
    if (gameState.status === 'waiting') return 'Esperando oponente';
    if (gameState.status === 'finished') return 'Partida finalizada';
    return gameState.turn === color ? 'Tu turno' : 'Turno del oponente';
  })();

  const activeNotice =
    isReconnecting
      ? {
          message: systemNotice ?? 'Conexión interrumpida. Reconectando...',
          tone: 'warning' as const,
        }
      : inactivitySecondsLeft !== null
        ? {
            message: `Sin movimientos recientes. La sala se cerrará en ${formatCountdown(inactivitySecondsLeft)} si no hay jugadas.`,
            tone: 'warning' as const,
          }
        : systemNotice
          ? {
              message: systemNotice,
              tone:
                gameState.inCheck || isOpponentReconnecting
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

  function handleExitButtonClick() {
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
    if (role === 'host') {
      onEndGame();
    } else {
      onLeaveGame();
    }
  }

  const exitLabel =
    role === 'host'
      ? confirmingExit
        ? '¿Confirmar cierre?'
        : 'Terminar juego'
      : confirmingExit
        ? '¿Confirmar salida?'
        : 'Salir de la partida';

  return (
    <main className="flex min-h-full flex-col items-center justify-center px-4 py-6">
      <div className="flex w-full max-w-[min(88vw,560px)] flex-col items-center gap-4">
        <header className="flex w-full items-center justify-between gap-3 text-sm">
          <span className="text-zinc-400">
            {color === 'w' ? 'Blancas' : 'Negras'} ·{' '}
            {role === 'host' ? 'Anfitrión' : 'Invitado'}
          </span>

          <div className="flex items-center gap-3">
            {role === 'host' && gameState.status === 'waiting' && (
              <button
                type="button"
                onClick={onOpenInviteModal}
                className="rounded-lg border border-zinc-700 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-900"
              >
                Enlace
              </button>
            )}
            <span className="font-medium text-zinc-100">{turnLabel}</span>
          </div>
        </header>

        {activeNotice && (
          <SystemNotice
            message={activeNotice.message}
            tone={activeNotice.tone}
          />
        )}

        <ChessBoard
          fen={gameState.fen}
          playerColor={color}
          canMove={canMove}
          onMove={onMove}
        />

        <footer className="flex w-full justify-end pt-1">
          <button
            type="button"
            onClick={handleExitButtonClick}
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

      {role === 'host' && showInviteModal && (
        <InviteModal inviteUrl={inviteUrl} onClose={onCloseInviteModal} />
      )}
    </main>
  );
}
