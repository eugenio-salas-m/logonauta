import { useEffect, useRef, useState } from 'react';
import type {
  AiDifficulty,
  GameAnalysisResult,
  GameStatePayload,
  PieceColor,
  PlayerRole,
  PromotionPiece,
} from '../types/socket';
import {
  AnalysisModal,
  type AnalysisProgressState,
} from './AnalysisModal';
import { AppLogo } from './AppLogo';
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
  isAiThinking: boolean;
  isInvitingAi: boolean;
  showInviteModal: boolean;
  showAnalysisModal: boolean;
  analysisProgress: AnalysisProgressState | null;
  analysisResult: GameAnalysisResult | null;
  analysisUsedFallback: boolean;
  analysisError: string | null;
  onOpenInviteModal: () => void;
  onCloseInviteModal: () => void;
  onInviteAi: (difficulty: AiDifficulty) => Promise<boolean>;
  onAnalyzeGame: () => void;
  onCloseAnalysisModal: () => void;
  onMove: (from: string, to: string, promotion?: PromotionPiece) => void;
  onEndGame: () => void;
  onLeaveGame: () => void;
}

const AI_DIFFICULTY_OPTIONS: Array<{ value: AiDifficulty; label: string }> = [
  { value: 'easy', label: 'Fácil' },
  { value: 'medium', label: 'Medio' },
  { value: 'hard', label: 'Difícil' },
];

const DIFFICULTY_LABELS: Record<AiDifficulty, string> = {
  easy: 'Fácil',
  medium: 'Medio',
  hard: 'Difícil',
};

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
  isAiThinking,
  isInvitingAi,
  showInviteModal,
  showAnalysisModal,
  analysisProgress,
  analysisResult,
  analysisUsedFallback,
  analysisError,
  onOpenInviteModal,
  onCloseInviteModal,
  onInviteAi,
  onAnalyzeGame,
  onCloseAnalysisModal,
  onMove,
  onEndGame,
  onLeaveGame,
}: GameScreenProps) {
  const [confirmingExit, setConfirmingExit] = useState(false);
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [selectedDifficulty, setSelectedDifficulty] =
    useState<AiDifficulty>('medium');
  const confirmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (gameState.status !== 'waiting') {
      setShowAiPanel(false);
    }
  }, [gameState.status]);

  const inviteUrl = `${window.location.origin}/sala/${roomId}`;
  const canMove =
    !isReconnecting &&
    !isOpponentReconnecting &&
    !isAiThinking &&
    gameState.status === 'playing' &&
    gameState.turn === color;

  const turnLabel = (() => {
    if (isReconnecting) return 'Reconectando...';
    if (isOpponentReconnecting) return 'Esperando reconexión';
    if (isAiThinking) return 'IA pensando...';
    if (gameState.status === 'waiting') return 'Esperando oponente';
    if (gameState.status === 'finished') return 'Partida finalizada';
    return gameState.turn === color ? 'Tu turno' : 'Turno del oponente';
  })();

  const roleSummary =
    gameState.opponentType === 'ai' && gameState.aiDifficulty
      ? `${color === 'w' ? 'Blancas' : 'Negras'} · vs IA (${DIFFICULTY_LABELS[gameState.aiDifficulty]})`
      : `${color === 'w' ? 'Blancas' : 'Negras'} · ${role === 'host' ? 'Anfitrión' : 'Invitado'}`;

  const activeNotice = isReconnecting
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

  async function handleConfirmInviteAi() {
    const ok = await onInviteAi(selectedDifficulty);
    if (ok) {
      setShowAiPanel(false);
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

  const canAnalyze =
    gameState.status === 'finished' &&
    Boolean(gameState.moves && gameState.moves.length > 0);

  return (
    <main className="flex min-h-full flex-col items-center justify-center px-4 py-6">
      <div className="flex w-full max-w-[min(88vw,560px)] flex-col items-center gap-4">
        <header className="flex w-full flex-wrap items-center justify-between gap-2 text-sm">
          <div className="flex items-center gap-2 text-zinc-400">
            <AppLogo className="h-6 w-6 shrink-0" />
            <span>{roleSummary}</span>
          </div>

          <div className="flex items-center gap-2">
            {role === 'host' && gameState.status === 'waiting' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setShowAiPanel(false);
                    onOpenInviteModal();
                  }}
                  className="rounded-lg border border-zinc-700 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-900"
                >
                  Enlace
                </button>
                <button
                  type="button"
                  onClick={() => setShowAiPanel((current) => !current)}
                  aria-expanded={showAiPanel}
                  className={`rounded-lg border px-3 py-1 text-xs font-medium transition ${
                    showAiPanel
                      ? 'border-zinc-400 bg-zinc-800 text-zinc-100'
                      : 'border-zinc-700 text-zinc-200 hover:border-zinc-500 hover:bg-zinc-900'
                  }`}
                >
                  Invitar IA
                </button>
              </>
            )}
            <span className="font-medium text-zinc-100">{turnLabel}</span>
          </div>
        </header>

        {role === 'host' && gameState.status === 'waiting' && showAiPanel && (
          <section
            aria-label="Seleccionar nivel de IA"
            className="w-full rounded-xl border border-zinc-800 bg-zinc-900/95 p-4"
          >
            <fieldset disabled={isInvitingAi}>
              <legend className="text-xs font-medium text-zinc-300">
                Nivel del agente IA
              </legend>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {AI_DIFFICULTY_OPTIONS.map(({ value, label }) => {
                  const checked = selectedDifficulty === value;
                  return (
                    <label
                      key={value}
                      className={`flex cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                        checked
                          ? 'border-zinc-300 bg-zinc-800 text-zinc-100'
                          : 'border-zinc-700 bg-zinc-950/60 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200'
                      }`}
                    >
                      <input
                        type="radio"
                        name="ai-difficulty"
                        value={value}
                        checked={checked}
                        onChange={() => setSelectedDifficulty(value)}
                        className="accent-zinc-100"
                      />
                      <span>{label}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAiPanel(false)}
                disabled={isInvitingAi}
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-200 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmInviteAi()}
                disabled={isInvitingAi}
                className="rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-60"
              >
                {isInvitingAi ? 'Iniciando...' : 'Jugar contra IA'}
              </button>
            </div>
          </section>
        )}

        {activeNotice && (
          <SystemNotice
            message={activeNotice.message}
            tone={activeNotice.tone}
          />
        )}

        <ChessBoard
          fen={gameState.fen}
          moveSeq={gameState.moveSeq}
          lastMove={gameState.lastMove}
          playerColor={color}
          canMove={canMove}
          onMove={onMove}
        />

        <footer className="flex w-full flex-wrap items-center justify-end gap-2 pt-1">
          {canAnalyze && (
            <button
              type="button"
              onClick={onAnalyzeGame}
              className="rounded-lg border border-sky-500/50 bg-sky-950/40 px-4 py-2 text-sm font-medium text-sky-100 transition hover:border-sky-400 hover:bg-sky-950/70"
            >
              Analizar partida
            </button>
          )}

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

      <AnalysisModal
        isOpen={showAnalysisModal}
        moves={gameState.moves ?? []}
        playerColor={color}
        progress={analysisProgress}
        result={analysisResult}
        usedFallback={analysisUsedFallback}
        error={analysisError}
        onRetry={onAnalyzeGame}
        onClose={onCloseAnalysisModal}
      />
    </main>
  );
}
