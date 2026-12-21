import { useEffect, useMemo, useState } from 'react';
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

interface SquareData {
  square: string;
  fileIndex: number;
  rankIndex: number;
  piece: { type: PieceSymbol; color: PieceColor } | null;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;

function isPawnPromotionAttempt(
  piece: { type: PieceSymbol; color: PieceColor } | null,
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

export function ChessBoard({
  fen,
  playerColor,
  canMove,
  onMove,
}: ChessBoardProps) {
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{
    from: string;
    to: string;
  } | null>(null);

  useEffect(() => {
    setSelectedSquare(null);
    setPendingPromotion(null);
  }, [fen, canMove]);

  const { squares, pieceMap } = useMemo(() => {
    const chess = new Chess(fen);
    const board = chess.board();
    const map = new Map<string, { type: PieceSymbol; color: PieceColor }>();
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

  function handleSquareClick(square: string) {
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

  return (
    <>
      <div
        className="grid aspect-square w-full max-w-[min(88vw,560px)] grid-cols-8 grid-rows-8 overflow-hidden rounded-xl border border-zinc-800 shadow-2xl"
        role="grid"
        aria-label="Tablero de ajedrez"
      >
        {squares.map(({ square, fileIndex, rankIndex, piece }) => {
          const isLightSquare = (fileIndex + rankIndex) % 2 === 0;
          const isSelected = selectedSquare === square;
          const isDraggable = Boolean(
            canMove && piece && piece.color === playerColor
          );

          return (
            <button
              key={square}
              type="button"
              onClick={() => handleSquareClick(square)}
              onDragOver={(event) => {
                if (canMove) {
                  event.preventDefault();
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                const from = event.dataTransfer.getData('text/plain');
                if (from) {
                  attemptMove(from, square);
                }
              }}
              aria-label={square}
              className={`relative flex items-center justify-center p-1 transition-none focus:outline-none ${
                isLightSquare ? 'bg-board-light' : 'bg-board-dark'
              } ${isSelected ? 'ring-2 ring-inset ring-zinc-950/90' : ''} ${
                isDraggable ? 'cursor-pointer' : 'cursor-default'
              }`}
            >
              {piece && (
                <div
                  draggable={isDraggable}
                  onDragStart={(event) => {
                    if (!isDraggable) {
                      event.preventDefault();
                      return;
                    }
                    event.dataTransfer.setData('text/plain', square);
                    event.dataTransfer.effectAllowed = 'move';
                    setSelectedSquare(square);
                  }}
                  className="h-full w-full"
                >
                  <ChessPieceSvg type={piece.type} color={piece.color} />
                </div>
              )}
            </button>
          );
        })}
      </div>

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
