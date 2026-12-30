import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createClientSocket,
  type TypedClientSocket,
} from '../services/socket';
import {
  countFilledCells,
  generateSudoku,
  validateSudokuSubmission,
} from '../services/sudokuGenerator';
import type {
  InactivityWarningPayload,
  PlayerRole,
  RoomStatus,
  SudokuDifficulty,
  SudokuFinishedPayload,
  SudokuStartPayload,
  SudokuStatePayload,
} from '../types/socket';

export interface ActiveSudokuSession {
  mode: 'solo' | 'duel';
  roomId?: string;
  role?: PlayerRole;
  reconnectToken?: string;
  difficulty: SudokuDifficulty;
  status: RoomStatus;
  round: number;
  puzzle: number[] | null;
  grid: number[];
  notes: number[][];
  myFilledCount: number;
  opponentFilledCount: number;
  winner?: PlayerRole | 'solo';
  rematchRequestedByMe: boolean;
  rematchRequestedByOpponent: boolean;
}

function createEmptyNotes(): number[][] {
  return Array.from({ length: 81 }, () => []);
}

function extractSudokuRoomIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/sudoku\/([A-Za-z0-9_-]+)\/?$/);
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

export function useSudokuRoom() {
  const socketRef = useRef<TypedClientSocket | null>(null);
  const intentionalCloseRef = useRef(false);
  const sessionRef = useRef<ActiveSudokuSession | null>(null);
  const isReconnectingRef = useRef(false);
  const isSubmittingRef = useRef(false);

  const [session, setSession] = useState<ActiveSudokuSession | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [isOpponentReconnecting, setIsOpponentReconnecting] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [systemNotice, setSystemNotice] = useState<string | null>(null);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inactivityClosesAt, setInactivityClosesAt] = useState<number | null>(
    null
  );
  const [inactivitySecondsLeft, setInactivitySecondsLeft] = useState<
    number | null
  >(null);

  sessionRef.current = session;
  isReconnectingRef.current = isReconnecting;
  isSubmittingRef.current = isSubmitting;

  const getSocket = useCallback((): TypedClientSocket => {
    if (!socketRef.current) {
      socketRef.current = createClientSocket();
    }
    return socketRef.current;
  }, []);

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

  const redirectToHome = useCallback((notice: string | null) => {
    sessionRef.current = null;
    isReconnectingRef.current = false;
    isSubmittingRef.current = false;
    setSession(null);
    setShowInviteModal(false);
    setInactivityClosesAt(null);
    setInactivitySecondsLeft(null);
    setIsConnecting(false);
    setIsReconnecting(false);
    setIsOpponentReconnecting(false);
    setIsSubmitting(false);
    setSystemNotice(notice);

    if (window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
    }
  }, []);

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

  useEffect(() => {
    const handlePageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      const current = sessionRef.current;
      if (!current || current.mode !== 'duel' || !current.roomId || !current.reconnectToken) {
        return;
      }
      intentionalCloseRef.current = true;
      sendBeaconExit(current.roomId, current.reconnectToken);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const current = sessionRef.current;
      const socket = socketRef.current;

      if (current?.mode === 'duel' && socket && !socket.connected) {
        socket.connect();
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
      const current = sessionRef.current;
      if (
        !current ||
        current.mode !== 'duel' ||
        !current.roomId ||
        !current.reconnectToken ||
        !isReconnectingRef.current
      ) {
        return;
      }

      socket.emit(
        'sudoku:reconnect',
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
          setSession((prev) => {
            if (!prev || prev.mode !== 'duel') return prev;
            const sameRound =
              prev.round === response.state.round &&
              prev.puzzle !== null &&
              response.state.puzzle !== null;
            const nextGrid = sameRound
              ? prev.grid
              : response.state.puzzle
                ? response.state.puzzle.slice()
                : new Array<number>(81).fill(0);
            const nextNotes = sameRound ? prev.notes : createEmptyNotes();
            const myFilledCount = countFilledCells(nextGrid);

            return {
              ...prev,
              difficulty: response.state.difficulty,
              status: response.state.status,
              round: response.state.round,
              puzzle: response.state.puzzle,
              grid: nextGrid,
              notes: nextNotes,
              myFilledCount,
              opponentFilledCount: response.state.opponentFilledCount,
              winner: response.state.winner,
              rematchRequestedByMe: response.state.rematchRequestedByMe,
              rematchRequestedByOpponent:
                response.state.rematchRequestedByOpponent,
            };
          });
          applyInactivityWarning(response.inactivityWarning);
          setSystemNotice(response.state.notice ?? 'Conexión restablecida.');
        }
      );
    };

    const handleSudokuStart = (payload: SudokuStartPayload) => {
      setIsOpponentReconnecting(false);
      setShowInviteModal(false);
      setInactivityClosesAt(null);
      setInactivitySecondsLeft(null);
      setSession((prev) => {
        if (!prev || prev.mode !== 'duel') return prev;
        return {
          ...prev,
          difficulty: payload.difficulty,
          status: payload.status,
          round: payload.round,
          puzzle: payload.puzzle.slice(),
          grid: payload.puzzle.slice(),
          notes: createEmptyNotes(),
          myFilledCount: payload.initialFilledCount,
          opponentFilledCount: payload.initialFilledCount,
          winner: undefined,
          rematchRequestedByMe: false,
          rematchRequestedByOpponent: false,
        };
      });
      setSystemNotice(payload.notice);
    };

    const handleOpponentProgress = (payload: { filledCount: number }) => {
      setSession((prev) =>
        prev && prev.mode === 'duel'
          ? { ...prev, opponentFilledCount: payload.filledCount }
          : prev
      );
    };

    const handleSudokuFinished = (payload: SudokuFinishedPayload) => {
      setIsSubmitting(false);
      setInactivityClosesAt(null);
      setInactivitySecondsLeft(null);
      setSession((prev) => {
        if (!prev || prev.mode !== 'duel') return prev;
        const iWon = prev.role === payload.winner;
        return {
          ...prev,
          status: 'finished',
          winner: payload.winner,
          rematchRequestedByMe: false,
          rematchRequestedByOpponent: false,
          myFilledCount: iWon ? 81 : prev.myFilledCount,
          opponentFilledCount: iWon ? prev.opponentFilledCount : 81,
        };
      });
      setSystemNotice(
        sessionRef.current?.role === payload.winner
          ? '¡Ganaste el duelo! Completaste el Sudoku primero.'
          : 'Tu rival completó el Sudoku primero.'
      );
    };

    const handleRematchOffered = (payload: { notice: string }) => {
      setSession((prev) =>
        prev && prev.mode === 'duel'
          ? { ...prev, rematchRequestedByOpponent: true }
          : prev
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

    const handleOpponentLeft = (payload: {
      status: RoomStatus;
      notice: string;
    }) => {
      setIsOpponentReconnecting(false);
      setSession((prev) =>
        prev && prev.mode === 'duel'
          ? {
              ...prev,
              status: payload.status,
              rematchRequestedByMe: false,
              rematchRequestedByOpponent: false,
            }
          : prev
      );
      setSystemNotice(payload.notice);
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

      if (!sessionRef.current || sessionRef.current.mode !== 'duel') return;

      if (reason === 'io client disconnect') {
        redirectToHome('Se cerró la conexión con el servidor.');
        return;
      }

      isReconnectingRef.current = true;
      setIsReconnecting(true);
      setSystemNotice('Conexión interrumpida. Reconectando...');

      if (reason === 'io server disconnect') {
        socket.connect();
      }
    };

    const handleReconnectFailed = () => {
      if (!sessionRef.current || sessionRef.current.mode !== 'duel') return;
      intentionalCloseRef.current = true;
      socket.disconnect();
      redirectToHome('Se perdió la conexión con el servidor.');
    };

    socket.on('connect', handleConnect);
    socket.on('sudoku:start', handleSudokuStart);
    socket.on('sudoku:opponent_progress', handleOpponentProgress);
    socket.on('sudoku:finished', handleSudokuFinished);
    socket.on('sudoku:rematch_offered', handleRematchOffered);
    socket.on('sudoku:opponent_reconnecting', handleOpponentReconnecting);
    socket.on('sudoku:opponent_reconnected', handleOpponentReconnected);
    socket.on('sudoku:opponent_left', handleOpponentLeft);
    socket.on('sudoku:inactivity_warning', handleInactivityWarning);
    socket.on('sudoku:closed', handleRoomClosed);
    socket.on('disconnect', handleDisconnect);
    socket.io.on('reconnect_failed', handleReconnectFailed);

    return () => {
      socket.off('connect', handleConnect);
      socket.off('sudoku:start', handleSudokuStart);
      socket.off('sudoku:opponent_progress', handleOpponentProgress);
      socket.off('sudoku:finished', handleSudokuFinished);
      socket.off('sudoku:rematch_offered', handleRematchOffered);
      socket.off('sudoku:opponent_reconnecting', handleOpponentReconnecting);
      socket.off('sudoku:opponent_reconnected', handleOpponentReconnected);
      socket.off('sudoku:opponent_left', handleOpponentLeft);
      socket.off('sudoku:inactivity_warning', handleInactivityWarning);
      socket.off('sudoku:closed', handleRoomClosed);
      socket.off('disconnect', handleDisconnect);
      socket.io.off('reconnect_failed', handleReconnectFailed);
    };
  }, [applyInactivityWarning, getSocket, redirectToHome]);

  const joinDuelRoomById = useCallback(
    async (roomId: string, isCancelled?: () => boolean) => {
      setIsConnecting(true);
      setSystemNotice(null);

      try {
        const socket = getSocket();
        await ensureSocketConnected(socket);
        if (isCancelled?.()) return;

        socket.emit('sudoku:join', { roomId }, (response) => {
          if (isCancelled?.()) return;

          if (!response.ok) {
            intentionalCloseRef.current = true;
            socket.disconnect();
            redirectToHome(response.message);
            return;
          }

          const state: SudokuStatePayload = response.state;
          const puzzle = state.puzzle ? state.puzzle.slice() : null;
          const grid = puzzle ? puzzle.slice() : new Array<number>(81).fill(0);

          setSession({
            mode: 'duel',
            roomId: response.roomId,
            role: response.role,
            reconnectToken: response.reconnectToken,
            difficulty: state.difficulty,
            status: state.status,
            round: state.round,
            puzzle,
            grid,
            notes: createEmptyNotes(),
            myFilledCount: countFilledCells(grid),
            opponentFilledCount: state.opponentFilledCount,
            winner: state.winner,
            rematchRequestedByMe: state.rematchRequestedByMe,
            rematchRequestedByOpponent: state.rematchRequestedByOpponent,
          });
          setShowInviteModal(false);
          setIsReconnecting(false);
          setIsOpponentReconnecting(false);
          setSystemNotice(state.notice ?? null);
          applyInactivityWarning(response.inactivityWarning);
          setIsConnecting(false);
        });
      } catch (error) {
        if (isCancelled?.()) return;
        const message =
          error instanceof Error
            ? error.message
            : 'No se pudo conectar al duelo de Sudoku.';
        redirectToHome(message);
      }
    },
    [applyInactivityWarning, getSocket, redirectToHome]
  );

  useEffect(() => {
    let cancelled = false;
    const sudokuRoomId = extractSudokuRoomIdFromPath(window.location.pathname);

    if (sudokuRoomId) {
      void joinDuelRoomById(sudokuRoomId, () => cancelled);
    }

    const handlePopState = () => {
      const nextRoomId = extractSudokuRoomIdFromPath(window.location.pathname);
      if (!nextRoomId && sessionRef.current?.mode === 'duel') {
        const socket = socketRef.current;
        if (socket?.connected) {
          intentionalCloseRef.current = true;
          socket.disconnect();
        }
        redirectToHome(null);
      } else if (nextRoomId && !sessionRef.current) {
        void joinDuelRoomById(nextRoomId);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      cancelled = true;
      window.removeEventListener('popstate', handlePopState);
    };
  }, [joinDuelRoomById, redirectToHome]);

  const startSoloGame = useCallback((difficulty: SudokuDifficulty) => {
    const generated = generateSudoku(difficulty);
    setSystemNotice(null);
    setShowInviteModal(false);
    setInactivityClosesAt(null);
    setInactivitySecondsLeft(null);
    setIsReconnecting(false);
    setIsOpponentReconnecting(false);
    setSession({
      mode: 'solo',
      difficulty,
      status: 'playing',
      round: 1,
      puzzle: generated.puzzle.slice(),
      grid: generated.puzzle.slice(),
      notes: createEmptyNotes(),
      myFilledCount: generated.initialFilledCount,
      opponentFilledCount: 0,
      rematchRequestedByMe: false,
      rematchRequestedByOpponent: false,
    });
  }, []);

  const createDuelRoom = useCallback(
    async (difficulty: SudokuDifficulty) => {
      setIsConnecting(true);
      setSystemNotice(null);

      try {
        const socket = getSocket();
        await ensureSocketConnected(socket);

        socket.emit('sudoku:create', { difficulty }, (response) => {
          if (!response.ok) {
            setIsConnecting(false);
            setSystemNotice(response.message);
            return;
          }

          window.history.pushState({}, '', `/sudoku/${response.roomId}`);
          setSession({
            mode: 'duel',
            roomId: response.roomId,
            role: response.role,
            reconnectToken: response.reconnectToken,
            difficulty: response.state.difficulty,
            status: response.state.status,
            round: response.state.round,
            puzzle: null,
            grid: new Array<number>(81).fill(0),
            notes: createEmptyNotes(),
            myFilledCount: 0,
            opponentFilledCount: 0,
            rematchRequestedByMe: false,
            rematchRequestedByOpponent: false,
          });
          setIsReconnecting(false);
          setIsOpponentReconnecting(false);
          setSystemNotice(response.state.notice ?? null);
          setShowInviteModal(true);
          setIsConnecting(false);
        });
      } catch (error) {
        setIsConnecting(false);
        setSystemNotice(
          error instanceof Error
            ? error.message
            : 'No se pudo crear la sala de duelo.'
        );
      }
    },
    [getSocket]
  );

  const submitBoard = useCallback((explicitGrid?: number[]) => {
    const current = sessionRef.current;
    if (!current || current.status !== 'playing' || !current.puzzle) return;

    const gridToCheck = explicitGrid ?? current.grid;
    const filled = countFilledCells(gridToCheck);
    if (filled < 81) {
      setSystemNotice('Completa las 81 casillas para comprobar el tablero.');
      return;
    }

    if (current.mode === 'solo') {
      const valid = validateSudokuSubmission(current.puzzle, gridToCheck);
      if (valid) {
        setSession((prev) =>
          prev
            ? {
                ...prev,
                status: 'finished',
                winner: 'solo',
                myFilledCount: 81,
              }
            : null
        );
        setSystemNotice('¡Sudoku completado correctamente!');
      } else {
        setSystemNotice(
          'El tablero tiene errores. Revisa filas, columnas y bloques.'
        );
      }
      return;
    }

    const socket = socketRef.current;
    if (!current.roomId || !socket?.connected || isSubmittingRef.current) {
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    socket.emit(
      'sudoku:submit',
      { roomId: current.roomId, grid: gridToCheck },
      (response) => {
        isSubmittingRef.current = false;
        setIsSubmitting(false);

        if (!response.ok) {
          setSystemNotice(response.message);
          return;
        }

        if (!response.valid && response.message) {
          setSystemNotice(response.message);
        }
      }
    );
  }, []);

  const setCellValue = useCallback(
    (index: number, value: number) => {
      const current = sessionRef.current;
      if (
        !current ||
        current.status !== 'playing' ||
        !current.puzzle ||
        current.puzzle[index] !== 0
      ) {
        return;
      }

      if (current.grid[index] === value) return;

      const nextGrid = current.grid.slice();
      nextGrid[index] = value;
      const nextNotes = current.notes.slice();
      nextNotes[index] = [];
      const filledCount = countFilledCells(nextGrid);

      setSession((prev) =>
        prev
          ? {
              ...prev,
              grid: nextGrid,
              notes: nextNotes,
              myFilledCount: filledCount,
            }
          : null
      );

      if (current.mode === 'duel' && current.roomId) {
        const socket = socketRef.current;
        if (socket?.connected) {
          socket.emit('sudoku:progress', {
            roomId: current.roomId,
            filledCount,
          });
        }
        setInactivityClosesAt(null);
        setInactivitySecondsLeft(null);
      }

      if (filledCount === 81) {
        submitBoard(nextGrid);
      }
    },
    [submitBoard]
  );

  const toggleCellNote = useCallback((index: number, digit: number) => {
    const current = sessionRef.current;
    if (
      !current ||
      current.status !== 'playing' ||
      !current.puzzle ||
      current.puzzle[index] !== 0 ||
      current.grid[index] !== 0
    ) {
      return;
    }

    setSession((prev) => {
      if (!prev) return null;
      const nextNotes = prev.notes.slice();
      const existing = nextNotes[index] ?? [];
      nextNotes[index] = existing.includes(digit)
        ? existing.filter((d) => d !== digit)
        : [...existing, digit].sort((a, b) => a - b);
      return {
        ...prev,
        notes: nextNotes,
      };
    });
  }, []);

  const clearCellNotes = useCallback((index: number) => {
    setSession((prev) => {
      if (!prev || prev.notes[index].length === 0) return prev;
      const nextNotes = prev.notes.slice();
      nextNotes[index] = [];
      return {
        ...prev,
        notes: nextNotes,
      };
    });
  }, []);

  const requestRematch = useCallback(() => {
    const current = sessionRef.current;
    const socket = socketRef.current;
    if (
      !current ||
      current.mode !== 'duel' ||
      !current.roomId ||
      current.status !== 'finished' ||
      !socket?.connected
    ) {
      return;
    }

    socket.emit(
      'sudoku:rematch_request',
      { roomId: current.roomId },
      (response) => {
        if (!response.ok) {
          setSystemNotice(response.message);
          return;
        }

        if (response.status === 'waiting_rival') {
          setSession((prev) =>
            prev ? { ...prev, rematchRequestedByMe: true } : null
          );
          setSystemNotice('Esperando al rival…');
        }
      }
    );
  }, []);

  const exitSudoku = useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;

    if (current.mode === 'solo') {
      redirectToHome(null);
      return;
    }

    const socket = socketRef.current;
    if (!current.roomId || !current.reconnectToken) {
      redirectToHome(null);
      return;
    }

    if (current.role === 'host') {
      if (socket?.connected) {
        socket.emit('sudoku:end', { roomId: current.roomId });
      } else {
        sendBeaconExit(current.roomId, current.reconnectToken);
        redirectToHome('El duelo ha finalizado.');
      }
      return;
    }

    if (socket?.connected) {
      socket.emit('sudoku:leave', { roomId: current.roomId }, () => {
        intentionalCloseRef.current = true;
        socket.disconnect();
        redirectToHome('Has salido del duelo.');
      });
    } else {
      sendBeaconExit(current.roomId, current.reconnectToken);
      redirectToHome('Has salido del duelo.');
    }
  }, [redirectToHome]);

  return {
    session,
    isConnecting,
    isReconnecting,
    isOpponentReconnecting,
    isSubmitting,
    systemNotice,
    inactivitySecondsLeft,
    showInviteModal,
    openInviteModal: () => setShowInviteModal(true),
    closeInviteModal: () => setShowInviteModal(false),
    startSoloGame,
    createDuelRoom,
    setCellValue,
    toggleCellNote,
    clearCellNotes,
    submitBoard: () => submitBoard(),
    requestRematch,
    exitSudoku,
  };
}
