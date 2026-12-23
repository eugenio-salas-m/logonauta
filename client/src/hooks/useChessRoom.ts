import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnalysisProgressState } from '../components/AnalysisModal';
import {
  createClientSocket,
  type TypedClientSocket,
} from '../services/socket';
import { StockfishEngine } from '../services/stockfishEngine';
import type {
  AiDifficulty,
  GameAnalysisResult,
  GameStatePayload,
  InactivityWarningPayload,
  PieceColor,
  PlayerRole,
  PromotionPiece,
} from '../types/socket';

interface ActiveRoom {
  roomId: string;
  role: PlayerRole;
  color: PieceColor;
  reconnectToken: string;
  gameState: GameStatePayload;
}

const MIN_AI_THINK_DISPLAY_MS = 320;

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

export function useChessRoom() {
  const socketRef = useRef<TypedClientSocket | null>(null);
  const stockfishRef = useRef<StockfishEngine | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const intentionalCloseRef = useRef(false);
  const activeRoomRef = useRef<ActiveRoom | null>(null);
  const isReconnectingRef = useRef(false);

  const [activeRoom, setActiveRoom] = useState<ActiveRoom | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [isOpponentReconnecting, setIsOpponentReconnecting] = useState(false);
  const [isAiThinking, setIsAiThinking] = useState(false);
  const [isInvitingAi, setIsInvitingAi] = useState(false);
  const [systemNotice, setSystemNotice] = useState<string | null>(null);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inactivityClosesAt, setInactivityClosesAt] = useState<number | null>(
    null
  );
  const [inactivitySecondsLeft, setInactivitySecondsLeft] = useState<
    number | null
  >(null);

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

  const stopStockfishTasks = useCallback((terminateWorker: boolean) => {
    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
    }
    if (analysisAbortRef.current) {
      analysisAbortRef.current.abort();
      analysisAbortRef.current = null;
    }
    if (terminateWorker && stockfishRef.current) {
      stockfishRef.current.terminate();
      stockfishRef.current = null;
    }
  }, []);

  const redirectToHome = useCallback(
    (notice: string | null) => {
      stopStockfishTasks(true);
      activeRoomRef.current = null;
      isReconnectingRef.current = false;
      setActiveRoom(null);
      setShowInviteModal(false);
      setShowAnalysisModal(false);
      setAnalysisProgress(null);
      setAnalysisResult(null);
      setAnalysisUsedFallback(false);
      setAnalysisError(null);
      setInactivityClosesAt(null);
      setInactivitySecondsLeft(null);
      setIsConnecting(false);
      setIsReconnecting(false);
      setIsOpponentReconnecting(false);
      setIsAiThinking(false);
      setIsInvitingAi(false);
      setSystemNotice(notice);

      if (window.location.pathname !== '/') {
        window.history.replaceState({}, '', '/');
      }
    },
    [stopStockfishTasks]
  );

  useEffect(() => {
    return () => {
      stopStockfishTasks(true);
    };
  }, [stopStockfishTasks]);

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

    if (import.meta.env.DEV) {
      console.debug('[Logonauta:AI] Disparando turno Stockfish', {
        roomId,
        aiDifficulty,
        fen,
      });
    }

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
      setIsOpponentReconnecting(false);
      setActiveRoom((current) =>
        current
          ? {
              ...current,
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
  }, [applyInactivityWarning, getSocket, redirectToHome]);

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
    [applyInactivityWarning, getSocket, redirectToHome]
  );

  useEffect(() => {
    let cancelled = false;
    const roomIdFromPath = extractRoomIdFromPath(window.location.pathname);

    if (roomIdFromPath) {
      void joinRoomById(roomIdFromPath, () => cancelled);
    } else if (window.location.pathname !== '/') {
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

  const createRoom = useCallback(async () => {
    setIsConnecting(true);
    setSystemNotice(null);

    try {
      const socket = getSocket();
      await ensureSocketConnected(socket);

      socket.emit('room:create', (response) => {
        if (!response.ok) {
          setIsConnecting(false);
          setSystemNotice(response.message);
          return;
        }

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
        setShowInviteModal(true);
        setIsConnecting(false);
      });
    } catch (error) {
      setIsConnecting(false);
      setSystemNotice(
        error instanceof Error
          ? error.message
          : 'No se pudo crear la sala.'
      );
    }
  }, [getSocket]);

  const inviteAi = useCallback(
    (difficulty: AiDifficulty): Promise<boolean> => {
      const current = activeRoomRef.current;
      const socket = socketRef.current;
      if (!current || current.role !== 'host' || !socket?.connected) {
        return Promise.resolve(false);
      }

      setIsInvitingAi(true);
      return new Promise((resolve) => {
        socket.emit(
          'room:invite_ai',
          { roomId: current.roomId, difficulty },
          (response) => {
            setIsInvitingAi(false);
            if (!response.ok) {
              setSystemNotice(response.message);
              resolve(false);
              return;
            }

            // Precarga el Web Worker de Stockfish inmediatamente al invitar IA
            getStockfish().warmup();

            setShowInviteModal(false);
            setActiveRoom((prev) =>
              prev
                ? {
                    ...prev,
                    gameState: response.state,
                  }
                : null
            );
            setSystemNotice(response.state.notice ?? null);
            resolve(true);
          }
        );
      });
    },
    [getStockfish]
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
          setAnalysisError('Sin conexión con el servidor para generar el diagnóstico.');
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

  const makeMove = useCallback(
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
    isInvitingAi,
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
    inviteAi,
    analyzeGame,
    closeAnalysisModal,
    makeMove,
    endGame,
    leaveGame,
  };
}
