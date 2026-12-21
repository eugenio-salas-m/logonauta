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
  return (
    <main className="flex min-h-full flex-col items-center justify-center px-4 py-8">
      <div className="flex w-full max-w-sm flex-col items-center gap-6">
        {systemNotice && <SystemNotice message={systemNotice} />}

        <button
          type="button"
          onClick={onPlay}
          disabled={isConnecting}
          className="rounded-xl bg-zinc-100 px-12 py-4 text-lg font-medium tracking-wide text-zinc-950 shadow-lg transition hover:bg-white active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isConnecting ? 'Conectando...' : 'Jugar'}
        </button>
      </div>
    </main>
  );
}
