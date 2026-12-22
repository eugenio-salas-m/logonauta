import { AppLogo } from './AppLogo';
import { ChessPieceSvg } from './ChessPieceSvg';
import { SystemNotice } from './SystemNotice';

interface HomeScreenProps {
  isConnecting: boolean;
  systemNotice: string | null;
  onPlay: () => void;
}

export function HomeScreen({
  isConnecting,
  systemNotice,
  onPlay,
}: HomeScreenProps) {
  const actionLabel = isConnecting ? 'Conectando...' : 'Jugar';

  return (
    <main className="flex min-h-full flex-col items-center justify-center px-4 py-8">
      <div className="flex w-full max-w-sm flex-col items-center gap-8">
        <AppLogo className="h-20 w-20 drop-shadow-lg" />

        {systemNotice && <SystemNotice message={systemNotice} />}

        <button
          type="button"
          onClick={onPlay}
          disabled={isConnecting}
          aria-label={actionLabel}
          title={actionLabel}
          className="group flex h-24 w-24 items-center justify-center rounded-2xl border border-zinc-700/80 bg-slate-900 shadow-xl transition hover:border-zinc-400 hover:bg-slate-800 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <ChessPieceSvg
            type="n"
            color="w"
            className={`h-14 w-14 transition-transform group-hover:scale-105 ${
              isConnecting ? 'animate-pulse' : ''
            }`}
          />
          <span className="sr-only">{actionLabel}</span>
        </button>
      </div>
    </main>
  );
}
