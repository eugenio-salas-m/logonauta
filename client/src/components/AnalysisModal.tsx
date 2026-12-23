import type { GameAnalysisResult, MistakeSeverity } from '../types/socket';

export interface AnalysisProgressState {
  stage: 'stockfish' | 'gemini';
  completed: number;
  total: number;
}

interface AnalysisModalProps {
  isOpen: boolean;
  progress: AnalysisProgressState | null;
  result: GameAnalysisResult | null;
  usedFallback: boolean;
  error: string | null;
  onRetry: () => void;
  onClose: () => void;
}

const SEVERITY_BADGES: Record<
  MistakeSeverity,
  { label: string; className: string }
> = {
  inaccuracy: {
    label: 'Imprecisión',
    className: 'border-sky-500/40 bg-sky-950/50 text-sky-200',
  },
  mistake: {
    label: 'Error',
    className: 'border-amber-500/40 bg-amber-950/50 text-amber-200',
  },
  blunder: {
    label: 'Error grave',
    className: 'border-red-500/40 bg-red-950/50 text-red-200',
  },
};

export function AnalysisModal({
  isOpen,
  progress,
  result,
  usedFallback,
  error,
  onRetry,
  onClose,
}: AnalysisModalProps) {
  if (!isOpen) return null;

  const percent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="analysis-modal-title"
    >
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-6 py-4">
          <h2
            id="analysis-modal-title"
            className="text-base font-medium text-zinc-100"
          >
            Análisis de la partida
          </h2>
          {usedFallback && result && (
            <span className="rounded-md border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-300">
              Stockfish local
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {progress && (
            <div className="flex flex-col items-center gap-4 py-6 text-center">
              <p className="text-sm text-zinc-200">
                {progress.stage === 'stockfish'
                  ? `Evaluando jugadas con Stockfish (${progress.completed}/${progress.total})...`
                  : 'Generando diagnóstico pedagógico con IA...'}
              </p>

              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${
                    progress.stage === 'gemini'
                      ? 'w-full animate-pulse bg-sky-400'
                      : 'bg-zinc-200'
                  }`}
                  style={
                    progress.stage === 'stockfish'
                      ? { width: `${percent}%` }
                      : undefined
                  }
                />
              </div>

              <p className="text-xs text-zinc-500">
                El análisis corre en tu navegador y se borra al cerrar la sala.
              </p>
            </div>
          )}

          {!progress && error && (
            <div className="flex flex-col items-center gap-4 py-4 text-center">
              <p className="text-sm text-red-200">{error}</p>
              <button
                type="button"
                onClick={onRetry}
                className="rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white"
              >
                Reintentar
              </button>
            </div>
          )}

          {!progress && !error && result && (
            <div className="flex flex-col gap-5 text-sm">
              <section>
                <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                  Resumen
                </h3>
                <p className="mt-1.5 leading-relaxed text-zinc-200">
                  {result.summary}
                </p>
              </section>

              {result.weaknesses.length > 0 && (
                <section>
                  <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                    Puntos a mejorar
                  </h3>
                  <ul className="mt-2 space-y-1.5 text-zinc-300">
                    {result.weaknesses.map((item, idx) => (
                      <li key={idx} className="flex gap-2 leading-relaxed">
                        <span className="text-zinc-500">•</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section>
                <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                  Momentos críticos
                </h3>
                {result.keyMistakes.length === 0 ? (
                  <p className="mt-2 text-xs text-zinc-400">
                    No se detectaron imprecisiones ni errores relevantes en esta
                    partida.
                  </p>
                ) : (
                  <div className="mt-2.5 space-y-3">
                    {result.keyMistakes.map((mistake, idx) => {
                      const badge = SEVERITY_BADGES[mistake.severity];
                      return (
                        <article
                          key={`${mistake.moveNumber}-${idx}`}
                          className="rounded-xl border border-zinc-800 bg-zinc-950/75 p-4"
                        >
                          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-2.5">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-medium text-zinc-400">
                                Jugada {mistake.moveNumber}
                              </span>
                              <span className="text-zinc-600">·</span>
                              <span className="font-semibold text-zinc-100">
                                {mistake.pieceName}:{' '}
                                <span className="font-mono text-zinc-200">
                                  {mistake.from} → {mistake.to}
                                </span>
                              </span>
                            </div>

                            <span
                              className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                          </header>

                          <div className="mt-3 space-y-2 text-xs leading-relaxed">
                            <p className="text-zinc-300">
                              <span className="font-medium text-zinc-400">
                                Qué provocó / Riesgo:{' '}
                              </span>
                              {mistake.risk}
                            </p>

                            <p className="text-zinc-300">
                              <span className="font-medium text-emerald-300">
                                Mejor opción ({mistake.bestPieceName}:{' '}
                                <span className="font-mono">
                                  {mistake.bestFrom} → {mistake.bestTo}
                                </span>
                                ):{' '}
                              </span>
                              {mistake.betterOption}
                            </p>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        <div className="flex justify-end border-t border-zinc-800 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-700 px-4 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-800"
          >
            {progress ? 'Cancelar' : 'Cerrar'}
          </button>
        </div>
      </div>
    </div>
  );
}
