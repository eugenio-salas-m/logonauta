import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Chess, type PieceSymbol } from 'chess.js';
import type {
  LastMoveInfo,
  PieceColor,
  PromotionPiece,
} from '../types/socket';
import { ChessPieceSvg } from './ChessPieceSvg';
import { PromotionModal } from './PromotionModal';

export interface ChessBoardReplaySpec {
  fenBefore: string;
  fenAfter: string;
  move: LastMoveInfo;
  triggerKey: number;
}

export interface ChessBoardGhostPreview {
  fenAfterCandidate: string;
  from: string;
  to: string;
  allowOpponentGuess: boolean;
  onGuessMove: (
    from: string,
    to: string,
    promotion?: PromotionPiece
  ) => void;
}

interface ChessBoardProps {
  fen: string;
  moveSeq?: number;
  lastMove?: LastMoveInfo;
  playerColor: PieceColor;
  canMove?: boolean;
  interactive?: boolean;
  replay?: ChessBoardReplaySpec | null;
  ghostPreview?: ChessBoardGhostPreview | null;
  className?: string;
  onMove?: (from: string, to: string, promotion?: PromotionPiece) => void;
}

interface PieceInfo {
  type: PieceSymbol;
  color: PieceColor;
}

interface SquareData {
  square: string;
  fileIndex: number;
  rankIndex: number;
  piece: PieceInfo | null;
}

interface ActivePointerDrag {
  pointerId: number;
  pointerType: string;
  fromSquare: string;
  piece: PieceInfo;
  startX: number;
  startY: number;
  squareSize: number;
  isDragging: boolean;
}

interface GhostPieceState {
  fromSquare: string;
  piece: PieceInfo;
  x: number;
  y: number;
  size: number;
}

interface OpponentAnimationState {
  phase: 'highlight' | 'slide' | 'settle';
  prevFen: string;
  nextFen: string;
  move: LastMoveInfo;
  slideActive: boolean;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;
const DRAG_THRESHOLD_PX = 6;

const HIGHLIGHT_MS = 250;
const SLIDE_MS = 500;
const SETTLE_MS = 250;

function isPawnPromotionAttempt(
  piece: PieceInfo | null,
  from: string,
  to: string
): boolean {
  if (!piece || piece.type !== 'p') return false;
  const fromFile = from.charCodeAt(0);
  const toFile = to.charCodeAt(0);
  const fromRank = from[1];
  const toRank = to[1];

  if (Math.abs(fromFile - toFile) > 1) return false;

  if (piece.color === 'w') {
    return fromRank === '7' && toRank === '8';
  }
  return fromRank === '2' && toRank === '1';
}

function getTouchVerticalOffset(pointerType: string, squareSize: number): number {
  return pointerType === 'touch' ? Math.round(squareSize * 0.65) : 0;
}

function squareFromPoint(
  clientX: number,
  clientY: number,
  rect: DOMRect,
  playerColor: PieceColor
): string | null {
  if (
    clientX < rect.left ||
    clientX > rect.right ||
    clientY < rect.top ||
    clientY > rect.bottom
  ) {
    return null;
  }

  const col = Math.min(
    7,
    Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8))
  );
  const row = Math.min(
    7,
    Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8))
  );

  const fileIndex = playerColor === 'w' ? col : 7 - col;
  const rankIndex = playerColor === 'w' ? row : 7 - row;
  return `${FILES[fileIndex]}${RANKS[rankIndex]}`;
}

function squareToGridCoords(
  square: string,
  playerColor: PieceColor
): { col: number; row: number } {
  const fileIndex = square.charCodeAt(0) - 97; // 'a' -> 0
  const rankFromTop = 8 - Number.parseInt(square[1], 10); // '8' -> 0
  return {
    col: playerColor === 'w' ? fileIndex : 7 - fileIndex,
    row: playerColor === 'w' ? rankFromTop : 7 - rankFromTop,
  };
}

export function ChessBoard({
  fen,
  moveSeq = 0,
  lastMove,
  playerColor,
  canMove = false,
  interactive = true,
  replay = null,
  ghostPreview = null,
  className = 'max-w-[min(88vw,560px)]',
  onMove,
}: ChessBoardProps) {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<ActivePointerDrag | null>(null);
  const prevFenRef = useRef<string>(fen);
  const lastSeenSeqRef = useRef<number>(moveSeq);
  const lastMoveRef = useRef<LastMoveInfo | undefined>(lastMove);
  const pendingAnimRef = useRef<{
    prevFen: string;
    nextFen: string;
    move: LastMoveInfo;
  } | null>(null);
  const animCleanupRef = useRef<(() => void) | null>(null);

  lastMoveRef.current = lastMove;
  const isGuessingReply = Boolean(
    interactive && ghostPreview?.allowOpponentGuess
  );
  const activeMoveColor: PieceColor = isGuessingReply
    ? playerColor === 'w'
      ? 'b'
      : 'w'
    : playerColor;
  const effectiveOnMove = isGuessingReply
    ? ghostPreview?.onGuessMove
    : onMove;
  const isInteractive = Boolean(
    interactive &&
      (ghostPreview
        ? ghostPreview.allowOpponentGuess && Boolean(effectiveOnMove)
        : canMove && Boolean(effectiveOnMove))
  );

  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [ghostPiece, setGhostPiece] = useState<GhostPieceState | null>(null);
  const [animState, setAnimState] = useState<OpponentAnimationState | null>(
    null
  );
  const [pendingPromotion, setPendingPromotion] = useState<{
    from: string;
    to: string;
  } | null>(null);

  useEffect(() => {
    dragRef.current = null;
    setGhostPiece(null);
    setSelectedSquare(null);
    setPendingPromotion(null);
  }, [fen, ghostPreview?.fenAfterCandidate, isInteractive]);

  const runMoveAnimation = useCallback(
    (prevFen: string, nextFen: string, move: LastMoveInfo) => {
      if (animCleanupRef.current) {
        animCleanupRef.current();
        animCleanupRef.current = null;
      }

      let raf1 = 0;
      let raf2 = 0;

      setAnimState({
        phase: 'highlight',
        prevFen,
        nextFen,
        move,
        slideActive: false,
      });

      const slideTimer = window.setTimeout(() => {
        setAnimState((current) =>
          current
            ? { ...current, phase: 'slide', slideActive: false }
            : null
        );
        raf1 = window.requestAnimationFrame(() => {
          raf2 = window.requestAnimationFrame(() => {
            setAnimState((current) =>
              current && current.phase === 'slide'
                ? { ...current, slideActive: true }
                : current
            );
          });
        });
      }, HIGHLIGHT_MS);

      const settleTimer = window.setTimeout(() => {
        setAnimState((current) =>
          current
            ? { ...current, phase: 'settle', slideActive: false }
            : null
        );
      }, HIGHLIGHT_MS + SLIDE_MS);

      const finishTimer = window.setTimeout(() => {
        setAnimState(null);
        animCleanupRef.current = null;
      }, HIGHLIGHT_MS + SLIDE_MS + SETTLE_MS);

      animCleanupRef.current = () => {
        window.clearTimeout(slideTimer);
        window.clearTimeout(settleTimer);
        window.clearTimeout(finishTimer);
        if (raf1) window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
      };
    },
    []
  );

  // Modo interactivo (partida en vivo): anima únicamente jugadas del oponente
  useEffect(() => {
    if (!interactive) return;

    const prevFen = prevFenRef.current;
    const prevSeq = lastSeenSeqRef.current;

    if (moveSeq === prevSeq && prevFen === fen) {
      return;
    }

    prevFenRef.current = fen;
    lastSeenSeqRef.current = moveSeq;

    const currentLastMove = lastMoveRef.current;
    const shouldAnimateOpponent =
      moveSeq > prevSeq &&
      Boolean(currentLastMove) &&
      currentLastMove!.color !== playerColor &&
      prevFen !== fen;

    if (!shouldAnimateOpponent || !currentLastMove) {
      pendingAnimRef.current = null;
      if (animCleanupRef.current) {
        animCleanupRef.current();
        animCleanupRef.current = null;
      }
      setAnimState(null);
      return;
    }

    // Si la pestaña está en segundo plano (p. ej. al alternar entre anfitrión e invitado
    // en el mismo navegador), difiere la animación hasta que la pestaña vuelva a ser visible.
    if (document.visibilityState !== 'visible') {
      pendingAnimRef.current = {
        prevFen,
        nextFen: fen,
        move: currentLastMove,
      };
      setAnimState({
        phase: 'highlight',
        prevFen,
        nextFen: fen,
        move: currentLastMove,
        slideActive: false,
      });
      return;
    }

    pendingAnimRef.current = null;
    runMoveAnimation(prevFen, fen, currentLastMove);
  }, [interactive, fen, moveSeq, playerColor, runMoveAnimation]);

  // Modo solo lectura (repetición en análisis post-partida): anima bajo demanda
  useEffect(() => {
    if (interactive) return;

    if (!replay) {
      if (animCleanupRef.current) {
        animCleanupRef.current();
        animCleanupRef.current = null;
      }
      setAnimState(null);
      return;
    }

    runMoveAnimation(replay.fenBefore, replay.fenAfter, replay.move);
  }, [
    interactive,
    replay?.triggerKey,
    replay?.fenBefore,
    replay?.fenAfter,
    replay?.move.from,
    replay?.move.to,
    runMoveAnimation,
  ]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (!interactive || document.visibilityState !== 'visible') return;
      const pending = pendingAnimRef.current;
      if (!pending) return;
      pendingAnimRef.current = null;
      runMoveAnimation(pending.prevFen, pending.nextFen, pending.move);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (animCleanupRef.current) {
        animCleanupRef.current();
        animCleanupRef.current = null;
      }
    };
  }, [interactive, runMoveAnimation]);

  const baseFen = !interactive && replay
    ? replay.fenAfter
    : ghostPreview
      ? ghostPreview.fenAfterCandidate
      : fen;
  const renderedFen =
    !ghostPreview &&
    animState &&
    (animState.phase === 'highlight' || animState.phase === 'slide')
      ? animState.prevFen
      : baseFen;

  const { squares, pieceMap } = useMemo(() => {
    const chess = new Chess(renderedFen);
    const board = chess.board();
    const map = new Map<string, PieceInfo>();
    const list: SquareData[] = [];

    const rowIndices =
      playerColor === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
    const colIndices =
      playerColor === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];

    for (const r of rowIndices) {
      for (const c of colIndices) {
        const cell = board[r][c];
        const square = `${FILES[c]}${RANKS[r]}`;
        const piece = cell ? { type: cell.type, color: cell.color } : null;
        if (piece) {
          map.set(square, piece);
        }
        list.push({
          square,
          fileIndex: c,
          rankIndex: r,
          piece,
        });
      }
    }

    return { squares: list, pieceMap: map };
  }, [renderedFen, playerColor]);

  function attemptMove(from: string, to: string) {
    if (!isInteractive || !effectiveOnMove || from === to) {
      setSelectedSquare(null);
      return;
    }

    const movingPiece = pieceMap.get(from) ?? null;
    if (!movingPiece || movingPiece.color !== activeMoveColor) {
      setSelectedSquare(null);
      return;
    }

    if (isPawnPromotionAttempt(movingPiece, from, to)) {
      setPendingPromotion({ from, to });
      setSelectedSquare(null);
      return;
    }

    setSelectedSquare(null);
    effectiveOnMove(from, to);
  }

  function handleSquareTap(square: string) {
    if (!isInteractive) return;

    const clickedPiece = pieceMap.get(square) ?? null;

    if (!selectedSquare) {
      if (clickedPiece && clickedPiece.color === activeMoveColor) {
        setSelectedSquare(square);
      }
      return;
    }

    if (selectedSquare === square) {
      setSelectedSquare(null);
      return;
    }

    if (clickedPiece && clickedPiece.color === activeMoveColor) {
      setSelectedSquare(square);
      return;
    }

    attemptMove(selectedSquare, square);
  }

  function releasePointerSafely(pointerId: number) {
    const boardEl = boardRef.current;
    if (!boardEl) return;
    try {
      if (boardEl.hasPointerCapture(pointerId)) {
        boardEl.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignora si el puntero ya fue liberado por el navegador.
    }
  }

  function handleBoardPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isInteractive) return;
    if (animState && animState.phase !== 'settle') return;
    if (animState && animState.phase === 'settle') {
      setAnimState(null);
    }
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (dragRef.current !== null) return;

    const boardEl = boardRef.current;
    if (!boardEl) return;

    const rect = boardEl.getBoundingClientRect();
    const square = squareFromPoint(
      event.clientX,
      event.clientY,
      rect,
      playerColor
    );
    if (!square) return;

    const piece = pieceMap.get(square) ?? null;
    if (!piece || piece.color !== activeMoveColor) {
      handleSquareTap(square);
      return;
    }

    try {
      boardEl.setPointerCapture(event.pointerId);
    } catch {
      // Continúa con soporte de toque-a-toque si la captura falla.
    }

    dragRef.current = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      fromSquare: square,
      piece,
      startX: event.clientX,
      startY: event.clientY,
      squareSize: rect.width / 8,
      isDragging: false,
    };
  }

  function handleBoardPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isInteractive) return;
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    if (!drag.isDragging) {
      const distance = Math.hypot(
        event.clientX - drag.startX,
        event.clientY - drag.startY
      );
      if (distance < DRAG_THRESHOLD_PX) return;
      drag.isDragging = true;
      setSelectedSquare(null);
    }

    const yOffset = getTouchVerticalOffset(drag.pointerType, drag.squareSize);
    setGhostPiece({
      fromSquare: drag.fromSquare,
      piece: drag.piece,
      x: event.clientX,
      y: event.clientY - yOffset,
      size: drag.squareSize,
    });
  }

  function handleBoardPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isInteractive) return;
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    releasePointerSafely(event.pointerId);
    dragRef.current = null;
    setGhostPiece(null);

    if (!drag.isDragging) {
      handleSquareTap(drag.fromSquare);
      return;
    }

    const boardEl = boardRef.current;
    if (!boardEl) return;

    const rect = boardEl.getBoundingClientRect();
    const yOffset = getTouchVerticalOffset(drag.pointerType, drag.squareSize);
    const targetSquare = squareFromPoint(
      event.clientX,
      event.clientY - yOffset,
      rect,
      playerColor
    );

    if (targetSquare && targetSquare !== drag.fromSquare) {
      attemptMove(drag.fromSquare, targetSquare);
    }
  }

  function handleBoardPointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isInteractive) return;
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    releasePointerSafely(event.pointerId);
    dragRef.current = null;
    setGhostPiece(null);
  }

  const slidingPrimaryCoords =
    animState?.phase === 'slide'
      ? {
          from: squareToGridCoords(animState.move.from, playerColor),
          to: squareToGridCoords(animState.move.to, playerColor),
        }
      : null;

  const slidingRookCoords =
    animState?.phase === 'slide' && animState.move.castleRook
      ? {
          from: squareToGridCoords(animState.move.castleRook.from, playerColor),
          to: squareToGridCoords(animState.move.castleRook.to, playerColor),
        }
      : null;

  return (
    <>
      <div
        ref={boardRef}
        onPointerDown={isInteractive ? handleBoardPointerDown : undefined}
        onPointerMove={isInteractive ? handleBoardPointerMove : undefined}
        onPointerUp={isInteractive ? handleBoardPointerUp : undefined}
        onPointerCancel={isInteractive ? handleBoardPointerCancel : undefined}
        className={`relative grid aspect-square w-full select-none grid-cols-8 grid-rows-8 overflow-hidden rounded-xl border border-zinc-800 shadow-2xl ${
          isInteractive ? 'touch-none' : ''
        } ${className}`}
        role="grid"
        aria-label={
          interactive
            ? 'Tablero de ajedrez'
            : 'Vista previa de jugada en el tablero'
        }
      >
        {squares.map(({ square, fileIndex, rankIndex, piece }) => {
          const isLightSquare = (fileIndex + rankIndex) % 2 === 0;
          const isSelected = isInteractive && selectedSquare === square;
          const isDraggingOrigin =
            isInteractive && ghostPiece?.fromSquare === square;
          const isAnimHighlightOrigin =
            animState?.phase === 'highlight' &&
            animState.move.from === square;
          const isAnimSettleDest =
            animState?.phase === 'settle' && animState.move.to === square;
          const isHiddenDuringSlide =
            animState?.phase === 'slide' &&
            (animState.move.from === square ||
              animState.move.castleRook?.from === square);
          const isGhostOrigin = Boolean(
            ghostPreview && ghostPreview.from === square
          );
          const isGhostDest = Boolean(
            ghostPreview && ghostPreview.to === square
          );
          const isMovablePiece = Boolean(
            isInteractive &&
              (!animState || animState.phase === 'settle') &&
              piece &&
              piece.color === activeMoveColor
          );

          return (
            <div
              key={square}
              role="gridcell"
              aria-label={square}
              className={`relative flex items-center justify-center p-1 ${
                isLightSquare ? 'bg-board-light' : 'bg-board-dark'
              } ${isSelected ? 'ring-2 ring-inset ring-zinc-950/90' : ''} ${
                isAnimHighlightOrigin
                  ? 'ring-2 ring-inset ring-amber-400/90'
                  : ''
              } ${
                isAnimSettleDest
                  ? 'ring-2 ring-inset ring-amber-400/60 transition-shadow duration-200'
                  : ''
              } ${
                isGhostOrigin
                  ? 'ring-2 ring-inset ring-amber-400/50'
                  : ''
              } ${
                isGhostDest
                  ? 'ring-2 ring-inset ring-amber-400/80'
                  : ''
              } ${
                isMovablePiece
                  ? 'cursor-grab active:cursor-grabbing'
                  : 'cursor-default'
              }`}
            >
              {(isAnimHighlightOrigin || isGhostOrigin) && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-amber-400/20"
                />
              )}

              {piece && !isHiddenDuringSlide && (
                <div
                  className={`h-full w-full transition-transform duration-200 ${
                    isDraggingOrigin
                      ? 'opacity-25'
                      : isGhostDest
                        ? 'opacity-60'
                        : 'opacity-100'
                  } ${isAnimHighlightOrigin ? 'scale-105' : ''}`}
                >
                  <ChessPieceSvg type={piece.type} color={piece.color} />
                </div>
              )}
            </div>
          );
        })}

        {animState?.phase === 'slide' && slidingPrimaryCoords && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-30"
          >
            <div
              className="absolute left-0 top-0 h-[12.5%] w-[12.5%] p-1 will-change-transform"
              style={{
                transform: animState.slideActive
                  ? `translate3d(${slidingPrimaryCoords.to.col * 100}%, ${slidingPrimaryCoords.to.row * 100}%, 0)`
                  : `translate3d(${slidingPrimaryCoords.from.col * 100}%, ${slidingPrimaryCoords.from.row * 100}%, 0)`,
                transition: animState.slideActive
                  ? `transform ${SLIDE_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
                  : 'none',
              }}
            >
              <ChessPieceSvg
                type={animState.move.piece}
                color={animState.move.color}
                className="h-full w-full drop-shadow-lg"
              />
            </div>

            {slidingRookCoords && (
              <div
                className="absolute left-0 top-0 h-[12.5%] w-[12.5%] p-1 will-change-transform"
                style={{
                  transform: animState.slideActive
                    ? `translate3d(${slidingRookCoords.to.col * 100}%, ${slidingRookCoords.to.row * 100}%, 0)`
                    : `translate3d(${slidingRookCoords.from.col * 100}%, ${slidingRookCoords.from.row * 100}%, 0)`,
                  transition: animState.slideActive
                    ? `transform ${SLIDE_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
                    : 'none',
                }}
              >
                <ChessPieceSvg
                  type="r"
                  color={animState.move.color}
                  className="h-full w-full drop-shadow-lg"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {isInteractive && ghostPiece && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-50"
          style={{
            width: `${ghostPiece.size}px`,
            height: `${ghostPiece.size}px`,
            transform: `translate3d(${ghostPiece.x - ghostPiece.size / 2}px, ${ghostPiece.y - ghostPiece.size / 2}px, 0) scale(1.12)`,
          }}
        >
          <ChessPieceSvg
            type={ghostPiece.piece.type}
            color={ghostPiece.piece.color}
            className="h-full w-full drop-shadow-xl"
          />
        </div>
      )}

      {isInteractive && pendingPromotion && effectiveOnMove && (
        <PromotionModal
          color={activeMoveColor}
          onSelect={(piece) => {
            effectiveOnMove(pendingPromotion.from, pendingPromotion.to, piece);
            setPendingPromotion(null);
          }}
          onCancel={() => setPendingPromotion(null)}
        />
      )}
    </>
  );
}
