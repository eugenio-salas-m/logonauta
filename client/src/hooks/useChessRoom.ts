import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import type { AnalysisProgressState } from '../components/AnalysisModal';
import type { RiskPromptState } from '../components/GameScreen';
import {
  ensureAudioUnlockListeners,
  playChessSound,
  unlockChessAudio,
  type ChessSoundType,
} from '../services/chessAudio';
import {
  createClientSocket,
  type TypedClientSocket,
} from '../services/socket';
import { StockfishEngine } from '../services/stockfishEngine';
import type {
  GameAnalysisResult,
  GameStatePayload,
  InactivityWarningPayload,
  PieceColor,
  PlayerRole,
  PromotionPiece,
  RoomCreatePayload,
} from '../types/socket';

interface ActiveRoom {
  roomId: string;
  role: PlayerRole;
  color: PieceColor;
  reconnectToken: string;
  gameState: GameStatePayload;
}

const MIN_AI_THINK_DISPLAY_MS = 320;
const OPPONENT_SOUND_SETTLE_DELAY_MS = 740;

function extractRoomIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/sala\/([A-Za-z0-9_-]+)\/?$/);
  return match ? match[1] : null;
}

function ensureSocketConnected(socket: TypedClientSocket): Promise<void> {
  if (socket.connected) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error('Tiempo de espera agotado al conectar con el servidor.'));
    }, 10000);

    function handleConnect() {
      cleanup();
      resolve();
    }

    function handleConnectError() {
      cleanup();
      reject(new Error('No se pudo conectar con el servidor.'));
    }

    function cleanup() {
      window.clearTimeout(timeout);
      socket.off('connect', handleConnect);
      socket.off('connect_error', handleConnectError);
    }

    socket.once('connect', handleConnect);
    socket.once('connect_error', handleConnectError);
    socket.connect();
  });
}

function sendBeaconExit(roomId: string, token: string): void {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.sendBeacon !== 'function'
  ) {
    return;
  }

  const baseUrl = import.meta.env.VITE_SOCKET_URL || '';
  const url = `${baseUrl}/api/rooms/beacon-exit`;
  const payload = new Blob([JSON.stringify({ roomId, token })], {
    type: 'application/json',
  });
  navigator.sendBeacon(url, payload);
}

function resolveMoveSoundType(state: GameStatePayload): ChessSoundType {
  if (state.status === 'finished') return 'gameEnd';
  if (state.inCheck) return 'check';
  if (state.lastMove?.promotion) return 'promotion';
  if (state.lastMove?.castleRook) return 'castle';
  if (state.lastMove?.captured) return 'capture';
  return 'move';
}

export function useChessRoom() {
  const socketRef = useRef<TypedClientSocket | null>(null);
  const stockfishRef = useRef<StockfishEngine | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const riskAbortRef = useRef<AbortController | null>(null);
  const soundTimerRef = useRef<number | null>(null);
  const lastAudioSeqRef = useRef<number>(0);
  const intentionalCloseRef = useRef(false);
  const activeRoomRef = useRef<ActiveRoom | null>(null);
  const isReconnectingRef = useRef(false);

  const [activeRoom, setActiveRoom] = useState<ActiveRoom | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [isOpponentReconnecting, setIsOpponentReconnecting] = useState(false);
  const [isAiThinking, setIsAiThinking] = useState(false);
  const [systemNotice, setSystemNotice] = useState<string | null>(null);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inactivityClosesAt, setInactivityClosesAt] = useState<number | null>(
    null
  );
  const [inactivitySecondsLeft, setInactivitySecondsLeft] = useState<
    number | null
  >(null);

  // Risk alert + ghost anticipation state (exclusive to AI + Normal)
  const [riskAlertEnabled, setRiskAlertEnabled] = useState(false);
  const [isEvaluatingRisk, setIsEvaluatingRisk] = useState(false);
  const [riskPrompt, setRiskPrompt] = useState<RiskPromptState | null>(null);

  // Post-game analysis state
  const [showAnalysisModal, setShowAnalysisModal] = useState(false);
  const [analysisProgress, setAnalysisProgress] =
    useState<AnalysisProgressState | null>(null);
  const [analysisResult, setAnalysisResult] =
    useState<GameAnalysisResult | null>(null);
  const [analysisUsedFallback, setAnalysisUsedFallback] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  activeRoomRef.current = activeRoom;
  isReconnectingRef.current = isReconnecting;

  useEffect(() => {
    ensureAudioUnlockListeners();
  }, []);

  const clearScheduledSound = useCallback(() => {
    if (soundTimerRef.current !== null) {
      window.clearTimeout(soundTimerRef.current);
      soundTimerRef.current = null;
    }
  }, []);

  const clearRiskState = useCallback(() => {
    if (riskAbortRef.current) {
      riskAbortRef.current.abort();
      riskAbortRef.current = null;
    }
    setIsEvaluatingRisk(false);
    setRiskPrompt(null);
  }, []);

  const getSocket = useCallback((): TypedClientSocket => {
    if (!socketRef.current) {
      socketRef.current = createClientSocket();
    }
    return socketRef.current;
  }, []);

  const getStockfish = useCallback((): StockfishEngine => {
    if (!stockfishRef.current) {
      stockfishRef.current = new StockfishEngine();
    }
    return stockfishRef.current;
  }, []);

  const stopStockfishTasks = useCallback(
    (terminateWorker: boolean) => {
      if (aiAbortRef.current) {
        aiAbortRef.current.abort();
        aiAbortRef.current = null;
      }
      if (analysisAbortRef.current) {
        analysisAbortRef.current.abort();
        analysisAbortRef.current = null;
      }
      clearRiskState();
      if (terminateWorker && stockfishRef.current) {
        stockfishRef.current.terminate();
        stockfishRef.current = null;
      }
    },
    [clearRiskState]
  );

  const redirectToHome = useCallback(
    (notice: string | null) => {
      clearScheduledSound();
      stopStockfishTasks(true);
      activeRoomRef.current = null;
      isReconnectingRef.current = false;
      lastAudioSeqRef.current = 0;
      setActiveRoom(null);
      setShowInviteModal(false);
      setShowAnalysisModal(false);
      setAnalysisProgress(null);
      setAnalysisResult(null);
      setAnalysisUsedFallback(false);
      setAnalysisError(null);
      setRiskAlertEnabled(false);
      setInactivityClosesAt(null);
      setInactivitySecondsLeft(null);
      setIsConnecting(false);
      setIsReconnecting(false);
      setIsOpponentReconnecting(false);
      setIsAiThinking(false);
      setSystemNotice(notice);

      if (window.location.pathname !== '/') {
        window.history.replaceState({}, '', '/');
      }
    },
    [clearScheduledSound, stopStockfishTasks]
  );

  useEffect(() => {
    return () => {
      clearScheduledSound();
      stopStockfishTasks(true);
    };
  }, [clearScheduledSound, stopStockfishTasks]);

  const applyInactivityWarning = useCallback(
    (warning: InactivityWarningPayload | null) => {
      if (!warning) {
        setInactivityClosesAt(null);
        setInactivitySecondsLeft(null);
        return;
      }
      setInactivityClosesAt(warning.closesAt);
      setInactivitySecondsLeft(warning.remainingSeconds);
    },
    []
  );

  useEffect(() => {
    if (!inactivityClosesAt) {
      setInactivitySecondsLeft(null);
      return;
    }

    const updateRemaining = () => {
      const remaining = Math.max(
        0,
        Math.ceil((inactivityClosesAt - Date.now()) / 1000)
      );
      setInactivitySecondsLeft(remaining);
    };

    updateRemaining();
    const timer = window.setInterval(updateRemaining, 1000);
    return () => window.clearInterval(timer);
  }, [inactivityClosesAt]);

  // Clear risk alert prompt/toggle whenever game finishes or leaves AI + Normal
  useEffect(() => {
    const state = activeRoom?.gameState;
    if (
      !state ||
      state.opponentType !== 'ai' ||
      state.gameMode !== 'normal' ||
      state.status !== 'playing'
    ) {
      clearRiskState();
      if (state?.status === 'finished') {
        setRiskAlertEnabled(false);
      }
    }
  }, [
    activeRoom?.gameState.opponentType,
    activeRoom?.gameState.gameMode,
    activeRoom?.gameState.status,
    clearRiskState,
  ]);

  // Trigger Stockfish Web Worker locally whenever it is Black's turn in an AI room
  useEffect(() => {
    const room = activeRoom;
    if (
      !room ||
      room.role !== 'host' ||
      room.gameState.opponentType !== 'ai' ||
      !room.gameState.aiDifficulty ||
      room.gameState.status !== 'playing' ||
      room.gameState.turn !== 'b' ||
      isReconnecting
    ) {
      return;
    }

    const { roomId } = room;
    const { fen, aiDifficulty } = room.gameState;
    const controller = new AbortController();
    aiAbortRef.current = controller;
    setIsAiThinking(true);

    const startedAt = Date.now();
    const engine = getStockfish();

    void engine
      .computeMove(fen, aiDifficulty, controller.signal)
      .then(async (move) => {
        if (controller.signal.aborted) return;

        const elapsed = Date.now() - startedAt;
        if (elapsed < MIN_AI_THINK_DISPLAY_MS) {
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, MIN_AI_THINK_DISPLAY_MS - elapsed);
          });
        }

        if (controller.signal.aborted) return;
        const current = activeRoomRef.current;
        const socket = socketRef.current;
        if (
          !current ||
          current.roomId !== roomId ||
          current.gameState.fen !== fen ||
          !socket?.connected
        ) {
          return;
        }

        socket.emit(
          'game:ai_move',
          {
            roomId,
            from: move.from,
            to: move.to,
            promotion: move.promotion,
          },
          (response) => {
            if (!response.ok) {
              console.warn(
                '[Logonauta:AI] Servidor rechazó game:ai_move:',
                response.code,
                move
              );
            }
          }
        );
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === 'AbortError') return;
        console.error('[Logonauta:AI] Error en turno Stockfish:', error);
        setSystemNotice('No se pudo calcular la jugada de Stockfish.');
      })
      .finally(() => {
        if (aiAbortRef.current === controller) {
          aiAbortRef.current = null;
          setIsAiThinking(false);
        }
      });

    return () => {
      controller.abort();
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
        setIsAiThinking(false);
      }
    };
  }, [
    activeRoom?.roomId,
    activeRoom?.role,
    activeRoom?.gameState.fen,
    activeRoom?.gameState.status,
    activeRoom?.gameState.turn,
    activeRoom?.gameState.opponentType,
    activeRoom?.gameState.aiDifficulty,
    isReconnecting,
    getStockfish,
  ]);

  useEffect(() => {
    const handlePageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      const current = activeRoomRef.current;
      if (!current) return;
      intentionalCloseRef.current = true;
      sendBeaconExit(current.roomId, current.reconnectToken);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;

      const current = activeRoomRef.current;
      const socket = socketRef.current;

      if (current && socket && !socket.connected) {
        socket.connect();
        return;
      }

      if (!current && 'serviceWorker' in navigator) {
        void navigator.serviceWorker
          .getRegistration()
          .then((registration) => registration?.update())
          .catch(() => {
            // Ignora errores transitorios al comprobar actualización del SW.
          });
      }
    };

    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const socket = getSocket();

    const handleConnect = () => {
      const current = activeRoomRef.current;
      if (!current || !isReconnectingRef.current) return;

      socket.emit(
        'room:reconnect',
        { roomId: current.roomId, token: current.reconnectToken },
        (response) => {
          if (!response.ok) {
            intentionalCloseRef.current = true;
            socket.disconnect();
            redirectToHome(response.message);
            return;
          }

          isReconnectingRef.current = false;
          lastAudioSeqRef.current = response.state.moveSeq;
          clearRiskState();
          setIsReconnecting(false);
          setIsOpponentReconnecting(false);
          setActiveRoom((prev) =>
            prev
              ? {
                  ...prev,
                  gameState: response.state,
                }
              : null
          );
          applyInactivityWarning(response.inactivityWarning);
          setSystemNotice(response.state.notice ?? 'Conexión restablecida.');
        }
      );
    };

    const handleGuestJoined = (payload: {
      status: GameStatePayload['status'];
      notice: string;
    }) => {
      setIsOpponentReconnecting(false);
      setActiveRoom((current) =>
        current
          ? {
              ...current,
              gameState: {
                ...current.gameState,
                status: payload.status,
              },
            }
          : null
      );
      setShowInviteModal(false);
      setSystemNotice(payload.notice);
    };

    const handleGuestLeft = (payload: {
      status: GameStatePayload['status'];
      notice: string;
    }) => {
      setIsOpponentReconnecting(false);
      setActiveRoom((current) =>
        current
          ? {
              ...current,
              gameState: {
                ...current.gameState,
                status: payload.status,
              },
            }
          : null
      );
      setSystemNotice(payload.notice);
    };

    const handleOpponentReconnecting = (payload: { notice: string }) => {
      setIsOpponentReconnecting(true);
      setSystemNotice(payload.notice);
    };

    const handleOpponentReconnected = (payload: { notice: string }) => {
      setIsOpponentReconnecting(false);
      setSystemNotice(payload.notice);
    };

    const handleGameState = (state: GameStatePayload) => {
      const current = activeRoomRef.current;
      setIsOpponentReconnecting(false);
      clearRiskState();

      if (
        current &&
        state.moveSeq > lastAudioSeqRef.current &&
        state.lastMove
      ) {
        lastAudioSeqRef.current = state.moveSeq;
        const soundType = resolveMoveSoundType(state);
        clearScheduledSound();

        if (state.lastMove.color !== current.color) {
          soundTimerRef.current = window.setTimeout(() => {
            soundTimerRef.current = null;
            playChessSound(soundType);
          }, OPPONENT_SOUND_SETTLE_DELAY_MS);
        } else {
          playChessSound(soundType);
        }
      }

      setActiveRoom((prev) =>
        prev
          ? {
              ...prev,
              gameState: state,
            }
          : null
      );
      setInactivityClosesAt(null);
      setInactivitySecondsLeft(null);
      setSystemNotice(state.notice ?? null);
    };

    const handleInactivityWarning = (payload: InactivityWarningPayload) => {
      applyInactivityWarning(payload);
    };

    const handleRoomClosed = (payload: { notice: string }) => {
      intentionalCloseRef.current = true;
      socket.disconnect();
      redirectToHome(payload.notice);
    };

    const handleDisconnect = (reason: string) => {
      if (intentionalCloseRef.current) {
        intentionalCloseRef.current = false;
        return;
      }

      if (!activeRoomRef.current) return;

      if (reason === 'io client disconnect') {
        redirectToHome('Se cerró la conexión con el servidor.');
        return;
      }

      isReconnectingRef.current = true;
      clearRiskState();
      setIsReconnecting(true);
      setIsAiThinking(false);
      setSystemNotice('Conexión interrumpida. Reconectando...');

      if (reason === 'io server disconnect') {
        socket.connect();
      }
    };

    const handleReconnectFailed = () => {
      if (!activeRoomRef.current) return;
      intentionalCloseRef.current = true;
      socket.disconnect();
      redirectToHome('Se perdió la conexión con el servidor.');
    };

    socket.on('connect', handleConnect);
    socket.on('room:guest_joined', handleGuestJoined);
    socket.on('room:guest_left', handleGuestLeft);
    socket.on('room:opponent_reconnecting', handleOpponentReconnecting);
    socket.on('room:opponent_reconnected', handleOpponentReconnected);
    socket.on('game:state', handleGameState);
    socket.on('room:inactivity_warning', handleInactivityWarning);
    socket.on('room:closed', handleRoomClosed);
    socket.on('disconnect', handleDisconnect);
    socket.io.on('reconnect_failed', handleReconnectFailed);

    return () => {
      socket.off('connect', handleConnect);
      socket.off('room:guest_joined', handleGuestJoined);
      socket.off('room:guest_left', handleGuestLeft);
      socket.off('room:opponent_reconnecting', handleOpponentReconnecting);
      socket.off('room:opponent_reconnected', handleOpponentReconnected);
      socket.off('game:state', handleGameState);
      socket.off('room:inactivity_warning', handleInactivityWarning);
      socket.off('room:closed', handleRoomClosed);
      socket.off('disconnect', handleDisconnect);
      socket.io.off('reconnect_failed', handleReconnectFailed);
    };
  }, [
    applyInactivityWarning,
    clearRiskState,
    clearScheduledSound,
    getSocket,
    redirectToHome,
  ]);

  const joinRoomById = useCallback(
    async (roomId: string, isCancelled?: () => boolean) => {
      setIsConnecting(true);
      setSystemNotice(null);

      try {
        const socket = getSocket();
        await ensureSocketConnected(socket);
        if (isCancelled?.()) return;

        socket.emit('room:join', { roomId }, (response) => {
          if (isCancelled?.()) return;

          if (!response.ok) {
            intentionalCloseRef.current = true;
            socket.disconnect();
            redirectToHome(response.message);
            return;
          }

          lastAudioSeqRef.current = response.state.moveSeq;
          clearRiskState();
          setRiskAlertEnabled(false);
          setActiveRoom({
            roomId: response.roomId,
            role: response.role,
            color: response.color,
            reconnectToken: response.reconnectToken,
            gameState: response.state,
          });
          setShowInviteModal(false);
          setIsReconnecting(false);
          setIsOpponentReconnecting(false);
          setIsAiThinking(false);
          setSystemNotice(response.state.notice ?? null);
          applyInactivityWarning(response.inactivityWarning);
          setIsConnecting(false);
        });
      } catch (error) {
        if (isCancelled?.()) return;
        const message =
          error instanceof Error
            ? error.message
            : 'No se pudo conectar a la sala.';
        redirectToHome(message);
      }
    },
    [applyInactivityWarning, clearRiskState, getSocket, redirectToHome]
  );

  useEffect(() => {
    let cancelled = false;
    const roomIdFromPath = extractRoomIdFromPath(window.location.pathname);

    if (roomIdFromPath) {
      void joinRoomById(roomIdFromPath, () => cancelled);
    } else if (
      window.location.pathname !== '/' &&
      !/^\/sudoku\/[A-Za-z0-9_-]+\/?$/.test(window.location.pathname)
    ) {
      window.history.replaceState({}, '', '/');
    }

    const handlePopState = () => {
      const nextRoomId = extractRoomIdFromPath(window.location.pathname);
      if (!nextRoomId && activeRoomRef.current) {
        const socket = socketRef.current;
        if (socket?.connected) {
          intentionalCloseRef.current = true;
          socket.disconnect();
        }
        redirectToHome(null);
      } else if (nextRoomId && !activeRoomRef.current) {
        void joinRoomById(nextRoomId);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      cancelled = true;
      window.removeEventListener('popstate', handlePopState);
    };
  }, [joinRoomById, redirectToHome]);

  const createRoom = useCallback(
    async (options: RoomCreatePayload) => {
      unlockChessAudio();
      setIsConnecting(true);
      setSystemNotice(null);

      try {
        const socket = getSocket();
        await ensureSocketConnected(socket);

        socket.emit('room:create', options, (response) => {
          if (!response.ok) {
            setIsConnecting(false);
            setSystemNotice(response.message);
            return;
          }

          if (response.state.opponentType === 'ai') {
            getStockfish().warmup();
          }

          lastAudioSeqRef.current = response.state.moveSeq;
          clearRiskState();
          setRiskAlertEnabled(false);
          window.history.pushState({}, '', `/sala/${response.roomId}`);
          setActiveRoom({
            roomId: response.roomId,
            role: response.role,
            color: response.color,
            reconnectToken: response.reconnectToken,
            gameState: response.state,
          });
          setIsReconnecting(false);
          setIsOpponentReconnecting(false);
          setIsAiThinking(false);
          setSystemNotice(response.state.notice ?? null);
          setShowInviteModal(response.state.opponentType === 'human');
          setIsConnecting(false);
        });
      } catch (error) {
        setIsConnecting(false);
        setSystemNotice(
          error instanceof Error ? error.message : 'No se pudo crear la sala.'
        );
      }
    },
    [clearRiskState, getSocket, getStockfish]
  );

  const emitMoveToServer = useCallback(
    (from: string, to: string, promotion?: PromotionPiece) => {
      const current = activeRoomRef.current;
      const socket = socketRef.current;
      if (!current || !socket?.connected) return;

      socket.emit(
        'game:move',
        { roomId: current.roomId, from, to, promotion },
        () => {
          // El servidor difunde game:state cuando la jugada es válida;
          // las jugadas ilegales se rechazan silenciosamente sin sugerencias.
        }
      );
    },
    []
  );

  const toggleRiskAlert = useCallback(() => {
    unlockChessAudio();
    setRiskAlertEnabled((current) => {
      const next = !current;
      if (!next) {
        clearRiskState();
      }
      return next;
    });
  }, [clearRiskState]);

  const makeMove = useCallback(
    (from: string, to: string, promotion?: PromotionPiece) => {
      unlockChessAudio();
      const current = activeRoomRef.current;
      const socket = socketRef.current;
      if (!current || !socket?.connected) return;

      const shouldCheckRisk =
        riskAlertEnabled &&
        current.role === 'host' &&
        current.color === 'w' &&
        current.gameState.opponentType === 'ai' &&
        current.gameState.gameMode === 'normal' &&
        current.gameState.moveSeq >= 1 &&
        current.gameState.status === 'playing' &&
        current.gameState.turn === 'w';

      if (!shouldCheckRisk) {
        emitMoveToServer(from, to, promotion);
        return;
      }

      const fenBefore = current.gameState.fen;
      const probe = new Chess(fenBefore);
      let applied;
      try {
        applied = probe.move({ from, to, promotion });
      } catch {
        applied = null;
      }
      if (!applied) {
        // Jugada ilegal: se ignora en silencio sin sugerencias
        return;
      }

      const fenAfterCandidate = probe.fen();
      const { roomId } = current;

      clearRiskState();
      const controller = new AbortController();
      riskAbortRef.current = controller;
      setIsEvaluatingRisk(true);

      const engine = getStockfish();
      void engine
        .evaluateCandidateMove(
          fenBefore,
          { from, to, promotion },
          controller.signal
        )
        .then((assessment) => {
          if (controller.signal.aborted) return;

          const latest = activeRoomRef.current;
          if (
            !latest ||
            latest.roomId !== roomId ||
            latest.gameState.fen !== fenBefore
          ) {
            return;
          }

          if (assessment.isRisky && assessment.bestReplyUci) {
            setRiskPrompt({
              phase: 'confirm',
              candidate: { from, to, promotion },
              fenBefore,
              fenAfterCandidate,
              bestReplyUci: assessment.bestReplyUci,
              acceptableReplies: assessment.acceptableReplies,
            });
            return;
          }

          emitMoveToServer(from, to, promotion);
        })
        .catch((error: unknown) => {
          if (error instanceof Error && error.name === 'AbortError') return;
          emitMoveToServer(from, to, promotion);
        })
        .finally(() => {
          if (riskAbortRef.current === controller) {
            riskAbortRef.current = null;
            setIsEvaluatingRisk(false);
          }
        });
    },
    [clearRiskState, emitMoveToServer, getStockfish, riskAlertEnabled]
  );

  const confirmRiskyMove = useCallback(() => {
    unlockChessAudio();
    if (!riskPrompt) return;
    const { from, to, promotion } = riskPrompt.candidate;
    clearRiskState();
    emitMoveToServer(from, to, promotion);
  }, [clearRiskState, emitMoveToServer, riskPrompt]);

  const startGuessReply = useCallback(() => {
    unlockChessAudio();
    setRiskPrompt((prev) =>
      prev ? { ...prev, phase: 'guess_reply' } : null
    );
    setSystemNotice(
      'Mueve la pieza negra con la que crees que responderá el rival.'
    );
  }, []);

  const submitReplyGuess = useCallback(
    (from: string, to: string, promotion?: PromotionPiece) => {
      unlockChessAudio();
      if (!riskPrompt || riskPrompt.phase !== 'guess_reply') return;

      const probe = new Chess(riskPrompt.fenAfterCandidate);
      let applied;
      try {
        applied = probe.move({ from, to, promotion });
      } catch {
        applied = null;
      }
      if (!applied) {
        // Jugada ilegal de negras en vista fantasma: se ignora en silencio
        return;
      }

      const guessUci = `${applied.from}${applied.to}${applied.promotion ?? ''}`;
      const isDirectMateMatch =
        probe.isCheckmate() &&
        (() => {
          try {
            const bestCheck = new Chess(riskPrompt.fenAfterCandidate);
            const bestFrom = riskPrompt.bestReplyUci.slice(0, 2);
            const bestTo = riskPrompt.bestReplyUci.slice(2, 4);
            const bestPromo = riskPrompt.bestReplyUci[4] as
              | PromotionPiece
              | undefined;
            bestCheck.move({
              from: bestFrom,
              to: bestTo,
              promotion: bestPromo,
            });
            return bestCheck.isCheckmate();
          } catch {
            return false;
          }
        })();

      const guessedCorrectly =
        riskPrompt.acceptableReplies.includes(guessUci) || isDirectMateMatch;

      const originalCandidate = riskPrompt.candidate;
      clearRiskState();

      if (guessedCorrectly) {
        playChessSound('move');
        setSystemNotice(
          '¡Bien visto! Descartamos tu jugada de riesgo para que intentes otra.'
        );
        return;
      }

      setSystemNotice(
        'Esa no era la amenaza principal del rival. Se confirma tu jugada.'
      );
      emitMoveToServer(
        originalCandidate.from,
        originalCandidate.to,
        originalCandidate.promotion
      );
    },
    [clearRiskState, emitMoveToServer, riskPrompt]
  );

  const analyzeGame = useCallback(() => {
    const current = activeRoomRef.current;
    const socket = socketRef.current;
    if (
      !current ||
      current.gameState.status !== 'finished' ||
      !current.gameState.moves ||
      current.gameState.moves.length === 0
    ) {
      return;
    }

    setShowAnalysisModal(true);

    if (analysisResult) {
      return;
    }

    if (analysisAbortRef.current) {
      analysisAbortRef.current.abort();
    }

    const controller = new AbortController();
    analysisAbortRef.current = controller;
    setAnalysisError(null);
    setAnalysisUsedFallback(false);
    setAnalysisProgress({
      stage: 'stockfish',
      completed: 0,
      total: current.gameState.moves.length + 1,
    });

    const engine = getStockfish();
    void engine
      .analyzeGameMoves(
        current.gameState.moves,
        current.color,
        (completed, total) => {
          if (controller.signal.aborted) return;
          setAnalysisProgress({ stage: 'stockfish', completed, total });
        },
        controller.signal
      )
      .then((criticalMoments) => {
        if (controller.signal.aborted) return;

        if (!socket?.connected) {
          setAnalysisProgress(null);
          setAnalysisError(
            'Sin conexión con el servidor para generar el diagnóstico.'
          );
          return;
        }

        setAnalysisProgress({ stage: 'gemini', completed: 1, total: 1 });

        socket.emit(
          'game:analyze',
          {
            roomId: current.roomId,
            criticalMoments,
          },
          (response) => {
            if (controller.signal.aborted) return;
            setAnalysisProgress(null);

            if (!response.ok) {
              setAnalysisError(response.message);
              return;
            }

            setAnalysisResult(response.analysis);
            setAnalysisUsedFallback(response.usedFallback);
          }
        );
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === 'AbortError') return;
        setAnalysisProgress(null);
        setAnalysisError(
          error instanceof Error
            ? error.message
            : 'No se pudo analizar la partida con Stockfish.'
        );
      })
      .finally(() => {
        if (analysisAbortRef.current === controller) {
          analysisAbortRef.current = null;
        }
      });
  }, [analysisResult, getStockfish]);

  const closeAnalysisModal = useCallback(() => {
    if (analysisAbortRef.current) {
      analysisAbortRef.current.abort();
      analysisAbortRef.current = null;
    }
    setAnalysisProgress(null);
    setShowAnalysisModal(false);
  }, []);

  const endGame = useCallback(() => {
    const current = activeRoomRef.current;
    const socket = socketRef.current;
    if (!current || current.role !== 'host') return;

    stopStockfishTasks(false);

    if (socket?.connected) {
      socket.emit('game:end', { roomId: current.roomId });
    } else {
      sendBeaconExit(current.roomId, current.reconnectToken);
      redirectToHome('La partida ha finalizado.');
    }
  }, [redirectToHome, stopStockfishTasks]);

  const leaveGame = useCallback(() => {
    const current = activeRoomRef.current;
    const socket = socketRef.current;
    if (!current || current.role !== 'guest') return;

    stopStockfishTasks(false);

    if (socket?.connected) {
      socket.emit('room:leave', { roomId: current.roomId }, () => {
        intentionalCloseRef.current = true;
        socket.disconnect();
        redirectToHome('Has salido de la partida.');
      });
    } else {
      sendBeaconExit(current.roomId, current.reconnectToken);
      redirectToHome('Has salido de la partida.');
    }
  }, [redirectToHome, stopStockfishTasks]);

  return {
    activeRoom,
    isConnecting,
    isReconnecting,
    isOpponentReconnecting,
    isAiThinking,
    riskAlertEnabled,
    isEvaluatingRisk,
    riskPrompt,
    systemNotice,
    inactivitySecondsLeft,
    showInviteModal,
    showAnalysisModal,
    analysisProgress,
    analysisResult,
    analysisUsedFallback,
    analysisError,
    openInviteModal: () => setShowInviteModal(true),
    closeInviteModal: () => setShowInviteModal(false),
    createRoom,
    toggleRiskAlert,
    confirmRiskyMove,
    startGuessReply,
    submitReplyGuess,
    analyzeGame,
    closeAnalysisModal,
    makeMove,
    endGame,
    leaveGame,
  };
}
