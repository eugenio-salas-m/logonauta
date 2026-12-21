import type { PieceColor, PromotionPiece } from '../types/socket';
import { ChessPieceSvg } from './ChessPieceSvg';

interface PromotionModalProps {
  color: PieceColor;
  onSelect: (piece: PromotionPiece) => void;
  onCancel: () => void;
}

const PROMOTION_OPTIONS: Array<{ piece: PromotionPiece; label: string }> = [
  { piece: 'q', label: 'Dama' },
  { piece: 'r', label: 'Torre' },
  { piece: 'b', label: 'Alfil' },
  { piece: 'n', label: 'Caballo' },
];

export function PromotionModal({
  color,
  onSelect,
  onCancel,
}: PromotionModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="promotion-modal-title"
    >
      <div className="w-full max-w-xs rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl">
        <h2
          id="promotion-modal-title"
          className="text-center text-sm font-medium text-zinc-100"
        >
          Coronación de peón
        </h2>

        <div className="mt-4 grid grid-cols-4 gap-2">
          {PROMOTION_OPTIONS.map(({ piece, label }) => (
            <button
              key={piece}
              type="button"
              onClick={() => onSelect(piece)}
              title={label}
              aria-label={label}
              className="flex flex-col items-center justify-center rounded-xl border border-zinc-700 bg-zinc-800/70 p-2.5 transition hover:border-zinc-400 hover:bg-zinc-800"
            >
              <ChessPieceSvg type={piece} color={color} className="h-10 w-10" />
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onCancel}
          className="mt-4 w-full rounded-lg border border-zinc-700 py-1.5 text-xs text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-200"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}
