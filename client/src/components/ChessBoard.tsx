import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Chess, type PieceSymbol } from 'chess.js';
import type { PieceColor, PromotionPiece } from '../types/socket';
import { ChessPieceSvg } from './ChessPieceSvg';
import { PromotionModal } from './PromotionModal';

interface ChessBoardProps {
  fen: string;
  playerColor: PieceColor;
  canMove: boolean;
  onMove: (from: string, to: string, promotion?: PromotionPiece) => void;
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

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;
const DRAG_THRESHOLD_PX = 6;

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

export function ChessBoard({
  fen,
  playerColor,
  canMove,
  onMove,
}: ChessBoardProps) {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<ActivePointerDrag | null>(null);

  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [ghostPiece, setGhostPiece] = useState<GhostPieceState | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{
    from: string;
    to: string;
  } | null>(null);

  useEffect(() => {
    dragRef.current = null;
    setGhostPiece(null);
    setSelectedSquare(null);
    setPendingPromotion(null);
  }, [fen, canMove]);

  const { squares, pieceMap } = useMemo(() => {
    const chess = new Chess(fen);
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
  }, [fen, playerColor]);

  function attemptMove(from: string, to: string) {
    if (!canMove || from === to) {
      setSelectedSquare(null);
      return;
    }

    const movingPiece = pieceMap.get(from) ?? null;
    if (!movingPiece || movingPiece.color !== playerColor) {
      setSelectedSquare(null);
      return;
    }

    if (isPawnPromotionAttempt(movingPiece, from, to)) {
      setPendingPromotion({ from, to });
      setSelectedSquare(null);
      return;
    }

    setSelectedSquare(null);
    onMove(from, to);
  }

  function handleSquareTap(square: string) {
    if (!canMove) return;

    const clickedPiece = pieceMap.get(square) ?? null;

    if (!selectedSquare) {
      if (clickedPiece && clickedPiece.color === playerColor) {
        setSelectedSquare(square);
      }
      return;
    }

    if (selectedSquare === square) {
      setSelectedSquare(null);
      return;
    }

    if (clickedPiece && clickedPiece.color === playerColor) {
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
    if (!canMove) return;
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
    if (!piece || piece.color !== playerColor) {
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
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    releasePointerSafely(event.pointerId);
    dragRef.current = null;
    setGhostPiece(null);
  }

  return (
    <>
      <div
        ref={boardRef}
        onPointerDown={handleBoardPointerDown}
        onPointerMove={handleBoardPointerMove}
        onPointerUp={handleBoardPointerUp}
        onPointerCancel={handleBoardPointerCancel}
        className="grid aspect-square w-full max-w-[min(88vw,560px)] touch-none select-none grid-cols-8 grid-rows-8 overflow-hidden rounded-xl border border-zinc-800 shadow-2xl"
        role="grid"
        aria-label="Tablero de ajedrez"
      >
        {squares.map(({ square, fileIndex, rankIndex, piece }) => {
          const isLightSquare = (fileIndex + rankIndex) % 2 === 0;
          const isSelected = selectedSquare === square;
          const isDraggingOrigin = ghostPiece?.fromSquare === square;
          const isMovablePiece = Boolean(
            canMove && piece && piece.color === playerColor
          );

          return (
            <div
              key={square}
              role="gridcell"
              aria-label={square}
              className={`relative flex items-center justify-center p-1 ${
                isLightSquare ? 'bg-board-light' : 'bg-board-dark'
              } ${isSelected ? 'ring-2 ring-inset ring-zinc-950/90' : ''} ${
                isMovablePiece ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
              }`}
            >
              {piece && (
                <div
                  className={`h-full w-full ${
                    isDraggingOrigin ? 'opacity-25' : 'opacity-100'
                  }`}
                >
                  <ChessPieceSvg type={piece.type} color={piece.color} />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {ghostPiece && (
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

      {pendingPromotion && (
        <PromotionModal
          color={playerColor}
          onSelect={(piece) => {
            onMove(pendingPromotion.from, pendingPromotion.to, piece);
            setPendingPromotion(null);
          }}
          onCancel={() => setPendingPromotion(null)}
        />
      )}
    </>
  );
}
