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
import {
  ChessBoard,
  type ChessBoardGhostPreview,
} from './ChessBoard';
import { InviteModal } from './InviteModal';
import { SystemNotice } from './SystemNotice';

export interface RiskPromptState {
  phase: 'confirm' | 'guess_reply';
  candidate: {
    from: string;
    to: string;
    promotion?: PromotionPiece;
  };
  fenBefore: string;
  fenAfterCandidate: string;
  bestReplyUci: string;
  acceptableReplies: string[];
}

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
  riskAlertEnabled: boolean;
  isEvaluatingRisk: boolean;
  riskPrompt: RiskPromptState | null;
  showInviteModal: boolean;
  showAnalysisModal: boolean;
  analysisProgress: AnalysisProgressState | null;
  analysisResult: GameAnalysisResult | null;
  analysisUsedFallback: boolean;
  analysisError: string | null;
  onOpenInviteModal: () => void;
  onCloseInviteModal: () => void;
  onToggleRiskAlert: () => void;
  onConfirmRiskyMove: () => void;
  onStartGuessReply: () => void;
  onSubmitReplyGuess: (
    from: string,
    to: string,
    promotion?: PromotionPiece
  ) => void;
  onAnalyzeGame: () => void;
  onCloseAnalysisModal: () => void;
  onMove: (from: string, to: string, promotion?: PromotionPiece) => void;
  onEndGame: () => void;
  onLeaveGame: () => void;
}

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
  riskAlertEnabled,
  isEvaluatingRisk,
  riskPrompt,
  showInviteModal,
  showAnalysisModal,
  analysisProgress,
  analysisResult,
  analysisUsedFallback,
  analysisError,
  onOpenInviteModal,
  onCloseInviteModal,
  onToggleRiskAlert,
  onConfirmRiskyMove,
  onStartGuessReply,
  onSubmitReplyGuess,
  onAnalyzeGame,
  onCloseAnalysisModal,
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

  const showInviteLinkButton =
    role === 'host' &&
    gameState.opponentType === 'human' &&
    gameState.status === 'waiting';

  const showRiskAlertButton =
    role === 'host' &&
    gameState.opponentType === 'ai' &&
    gameState.gameMode === 'normal' &&
    gameState.moveSeq >= 1 &&
    gameState.status === 'playing';

  const canMove =
    !isReconnecting &&
    !isOpponentReconnecting &&
    !isAiThinking &&
    !isEvaluatingRisk &&
    !riskPrompt &&
    gameState.status === 'playing' &&
    gameState.turn === color;

  const turnLabel = (() => {
    if (isReconnecting) return 'Reconectando...';
    if (isOpponentReconnecting) return 'Esperando reconexión';
    if (isEvaluatingRisk) return 'Evaluando jugada...';
    if (riskPrompt?.phase === 'confirm') return '¿Está seguro?';
    if (riskPrompt?.phase === 'guess_reply') return 'Adivina la respuesta';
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
              gameState.inCheck ||
              isOpponentReconnecting ||
              riskPrompt !== null
                ? ('warning' as const)
                : ('info' as const),
          }
        : null;

  const ghostPreview: ChessBoardGhostPreview | null = riskPrompt
    ? {
        fenAfterCandidate: riskPrompt.fenAfterCandidate,
        from: riskPrompt.candidate.from,
        to: riskPrompt.candidate.to,
        allowOpponentGuess: riskPrompt.phase === 'guess_reply',
        onGuessMove: onSubmitReplyGuess,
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

  const canAnalyze =
    gameState.status === 'finished' &&
    Boolean(gameState.moves && gameState.moves.length > 0);

  return (
    <main className="flex min-h-full flex-col items-center justify-center px-4 py-6">
      <div className="flex w-full max-w-[min(88vw,560px)] flex-col items-center gap-4">
        <header className="flex w-full flex-wrap items-center justify-between gap-2 text-sm">
          <div className="flex flex-wrap items-center gap-2 text-zinc-400">
            <span>{roleSummary}</span>
            {gameState.gameMode === 'short_challenge' &&
              gameState.positionTitle && (
                <span className="rounded-md border border-zinc-800 bg-zinc-900/90 px-2 py-0.5 text-[11px] text-zinc-300">
                  {gameState.positionTitle}
                </span>
              )}
          </div>

          <div className="flex items-center gap-2">
            {showInviteLinkButton && (
              <button
                type="button"
                onClick={onOpenInviteModal}
                className="rounded-lg border border-zinc-700 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-900"
              >
                Enlace
              </button>
            )}

            {showRiskAlertButton && (
              <button
                type="button"
                onClick={onToggleRiskAlert}
                aria-pressed={riskAlertEnabled}
                className={`rounded-lg border px-3 py-1 text-xs font-medium transition ${
                  riskAlertEnabled
                    ? 'border-amber-400/80 bg-amber-500/20 text-amber-100 shadow-sm hover:bg-amber-500/30'
                    : 'border-zinc-700 text-zinc-300 hover:border-zinc-500 hover:bg-zinc-900 hover:text-zinc-100'
                }`}
              >
                Alerta de riesgo
              </button>
            )}

            <span className="font-medium text-zinc-100">{turnLabel}</span>
          </div>
        </header>

        {riskPrompt?.phase === 'confirm' && (
          <section
            role="alertdialog"
            aria-label="Confirmar jugada de riesgo"
            className="w-full rounded-xl border border-amber-500/50 bg-zinc-900/95 px-4 py-3 shadow-lg"
          >
            <p className="text-center text-sm font-medium text-amber-100">
              ¿Está seguro?
            </p>
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={onConfirmRiskyMove}
                className="rounded-lg border border-zinc-700 bg-zinc-950/70 px-3 py-2 text-xs font-medium text-zinc-100 transition hover:border-zinc-500 hover:bg-zinc-800"
              >
                Confirmar mi jugada
              </button>
              <button
                type="button"
                onClick={onStartGuessReply}
                className="rounded-lg border border-amber-500/60 bg-amber-500/20 px-3 py-2 text-xs font-medium text-amber-100 transition hover:bg-amber-500/30"
              >
                Adivinar respuesta del rival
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
          ghostPreview={ghostPreview}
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

      {role === 'host' &&
        gameState.opponentType === 'human' &&
        showInviteModal && (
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
