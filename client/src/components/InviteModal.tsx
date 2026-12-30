import { useState } from 'react';

interface InviteModalProps {
  inviteUrl: string;
  shareText?: string;
  onClose: () => void;
}

export function InviteModal({
  inviteUrl,
  shareText = 'Únete a mi partida de ajedrez',
  onClose,
}: InviteModalProps) {
  const [copied, setCopied] = useState(false);
  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const input = document.getElementById(
        'invite-link-input'
      ) as HTMLInputElement | null;
      if (input) {
        input.select();
        document.execCommand('copy');
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    }
  }

  async function handleShare() {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: 'Logonauta',
        text: shareText,
        url: inviteUrl,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      await handleCopy();
    }
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="invite-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
        <h2
          id="invite-modal-title"
          className="text-lg font-medium text-zinc-100"
        >
          Enlace de invitación
        </h2>
        <p className="mt-1.5 text-sm text-zinc-400">
          Comparte este enlace con tu oponente. Esta ventana se cerrará
          automáticamente cuando se conecte.
        </p>

        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            id="invite-link-input"
            type="text"
            readOnly
            value={inviteUrl}
            onFocus={(event) => event.currentTarget.select()}
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-200 focus:border-zinc-500 focus:outline-none"
          />
          <div className="flex shrink-0 gap-2">
            {canNativeShare && (
              <button
                type="button"
                onClick={() => void handleShare()}
                className="flex-1 rounded-lg bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-950 transition hover:bg-white sm:flex-none"
              >
                Compartir
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleCopy()}
              className={`flex-1 rounded-lg px-4 py-2 text-sm font-medium transition sm:flex-none ${
                canNativeShare
                  ? 'border border-zinc-700 bg-zinc-800 text-zinc-100 hover:border-zinc-500 hover:bg-zinc-700'
                  : 'bg-zinc-100 text-zinc-950 hover:bg-white'
              }`}
            >
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-700 px-3.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-zinc-100"
          >
            Ver tablero
          </button>
        </div>
      </div>
    </div>
  );
}
