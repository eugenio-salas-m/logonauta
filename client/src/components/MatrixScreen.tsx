import { useCallback, useEffect, useRef, useState } from 'react';
import {
  generateMatrixPattern,
  MATRIX_LEVELS,
  TOTAL_MATRIX_ROUNDS,
} from '../data/matrixLevels';
import { playMatrixSound, unlockMatrixAudio } from '../services/matrixAudio';
import { MatrixBoard, type MatrixPhase } from './MatrixBoard';

interface MatrixScreenProps {
  onExit: () => void;
}

const ENTER_MS = 500;
const POSITION_PAUSE_MS = 1000;
const INPUT_LIMIT_MS = 15000;
const LOW_TIME_THRESHOLD_SECONDS = 5;
const REVIEW_HOLD_MS = 2000;
const EXIT_MS = 500;

interface RoundSnapshot {
  roundNumber: number;
  levelIndex: number;
  pattern: number[];
}

function createInitialRound(): RoundSnapshot {
  const firstLevel = MATRIX_LEVELS[0];
  return {
    roundNumber: 1,
    levelIndex: 0,
    pattern: generateMatrixPattern(
      firstLevel.rows,
      firstLevel.cols,
      firstLevel.targets
    ),
  };
}

export function MatrixScreen({ onExit }: MatrixScreenProps) {
  const [round, setRound] = useState<RoundSnapshot>(createInitialRound);
  const [phase, setPhase] = useState<MatrixPhase>('entering');
  const [selectedCells, setSelectedCells] = useState<number[]>([]);
  const [lowTimeSeconds, setLowTimeSeconds] = useState<number | null>(null);
  const [correctRounds, setCorrectRounds] = useState(0);
  const [maxLevelIndexReached, setMaxLevelIndexReached] = useState(0);
  const [confirmingExit, setConfirmingExit] = useState(false);

  const phaseTimerRef = useRef<number | null>(null);
  const countdownIntervalRef = useRef<number | null>(null);
  const confirmTimerRef = useRef<number | null>(null);
  const lowTimePlayedRef = useRef(false);
  const roundSucceededRef = useRef(false);
  const consecutiveFailuresRef = useRef(0);

  const levelConfig = MATRIX_LEVELS[round.levelIndex];

  const clearRoundTimers = useCallback(() => {
    if (phaseTimerRef.current !== null) {
      window.clearTimeout(phaseTimerRef.current);
      phaseTimerRef.current = null;
    }
    if (countdownIntervalRef.current !== null) {
      window.clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
  }, []);

  const clearAllTimers = useCallback(() => {
    clearRoundTimers();
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
  }, [clearRoundTimers]);

  useEffect(() => {
    unlockMatrixAudio();
    return () => {
      clearAllTimers();
    };
  }, [clearAllTimers]);

  useEffect(() => {
    clearRoundTimers();

    if (phase === 'entering') {
      phaseTimerRef.current = window.setTimeout(() => {
        setPhase('positioning');
      }, ENTER_MS);
      return clearRoundTimers;
    }

    if (phase === 'positioning') {
      phaseTimerRef.current = window.setTimeout(() => {
        playMatrixSound('multiselect');
        setPhase('showing');
      }, POSITION_PAUSE_MS);
      return clearRoundTimers;
    }

    if (phase === 'showing') {
      phaseTimerRef.current = window.setTimeout(() => {
        lowTimePlayedRef.current = false;
        setLowTimeSeconds(null);
        setPhase('input');
      }, levelConfig.showDurationMs);
      return clearRoundTimers;
    }

    if (phase === 'input') {
      const deadline = Date.now() + INPUT_LIMIT_MS;

      countdownIntervalRef.current = window.setInterval(() => {
        const remainingMs = deadline - Date.now();
        const remainingSec = Math.ceil(remainingMs / 1000);

        if (remainingSec <= LOW_TIME_THRESHOLD_SECONDS && remainingSec > 0) {
          if (!lowTimePlayedRef.current) {
            lowTimePlayedRef.current = true;
            playMatrixSound('lowTime');
          }
          setLowTimeSeconds(remainingSec);
        }
      }, 100);

      phaseTimerRef.current = window.setTimeout(() => {
        clearRoundTimers();
        setLowTimeSeconds(null);
        roundSucceededRef.current = false;
        playMatrixSound('berserk');
        setPhase('review');
      }, INPUT_LIMIT_MS);

      return clearRoundTimers;
    }

    if (phase === 'review') {
      phaseTimerRef.current = window.setTimeout(() => {
        setPhase('exiting');
      }, REVIEW_HOLD_MS);
      return clearRoundTimers;
    }

    if (phase === 'exiting') {
      phaseTimerRef.current = window.setTimeout(() => {
        if (round.roundNumber >= TOTAL_MATRIX_ROUNDS) {
          playMatrixSound('gameEnd');
          setPhase('summary');
          return;
        }

        let nextLevelIndex = round.levelIndex;
        if (roundSucceededRef.current) {
          consecutiveFailuresRef.current = 0;
          nextLevelIndex = Math.min(
            MATRIX_LEVELS.length - 1,
            round.levelIndex + 1
          );
        } else {
          consecutiveFailuresRef.current += 1;
          if (consecutiveFailuresRef.current >= 3 && round.levelIndex > 0) {
            nextLevelIndex = round.levelIndex - 1;
            consecutiveFailuresRef.current = 0;
          }
        }
        const nextLevel = MATRIX_LEVELS[nextLevelIndex];
        const nextPattern = generateMatrixPattern(
          nextLevel.rows,
          nextLevel.cols,
          nextLevel.targets,
          nextLevelIndex === round.levelIndex ? round.pattern : undefined
        );

        roundSucceededRef.current = false;
        setMaxLevelIndexReached((prev) => Math.max(prev, nextLevelIndex));
        setSelectedCells([]);
        setLowTimeSeconds(null);
        setRound({
          roundNumber: round.roundNumber + 1,
          levelIndex: nextLevelIndex,
          pattern: nextPattern,
        });
        setPhase('entering');
      }, EXIT_MS);
      return clearRoundTimers;
    }

    return clearRoundTimers;
  }, [clearRoundTimers, levelConfig.showDurationMs, phase, round]);

  const handleSelectCell = useCallback(
    (index: number) => {
      if (phase !== 'input') return;
      if (selectedCells.includes(index)) return;
      if (selectedCells.length >= levelConfig.targets) return;

      playMatrixSound('select');
      const nextSelected = [...selectedCells, index];
      setSelectedCells(nextSelected);

      if (nextSelected.length === levelConfig.targets) {
        clearRoundTimers();
        setLowTimeSeconds(null);

        const targetSet = new Set(round.pattern);
        const allCorrect = nextSelected.every((cell) => targetSet.has(cell));
        roundSucceededRef.current = allCorrect;

        if (allCorrect) {
          setCorrectRounds((count) => count + 1);
          playMatrixSound('check');
        } else {
          playMatrixSound('error');
        }

        setPhase('review');
      }
    },
    [clearRoundTimers, levelConfig.targets, phase, round.pattern, selectedCells]
  );

  function resetConfirm() {
    setConfirmingExit(false);
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
  }

  function handleExitClick() {
    if (phase === 'summary') {
      clearAllTimers();
      onExit();
      return;
    }

    if (!confirmingExit) {
      setConfirmingExit(true);
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
      confirmTimerRef.current = window.setTimeout(() => {
        setConfirmingExit(false);
        confirmTimerRef.current = null;
      }, 4000);
      return;
    }

    clearAllTimers();
    onExit();
  }

  function handlePlayAgain() {
    unlockMatrixAudio();
    clearAllTimers();
    roundSucceededRef.current = false;
    consecutiveFailuresRef.current = 0;
    lowTimePlayedRef.current = false;
    setConfirmingExit(false);
    setCorrectRounds(0);
    setMaxLevelIndexReached(0);
    setSelectedCells([]);
    setLowTimeSeconds(null);
    setRound(createInitialRound());
    setPhase('entering');
  }

  if (phase === 'summary') {
    const highestLevel = MATRIX_LEVELS[maxLevelIndexReached];

    return (
      <main className="home-enter flex min-h-full flex-col items-center justify-center bg-black px-5 py-8">
        <div className="flex w-full max-w-sm flex-col items-center gap-6 rounded-2xl border border-zinc-800 bg-zinc-950/90 p-6 text-center shadow-2xl">
          <h1 className="text-xl font-medium tracking-wide text-zinc-100">
            Memory Matrix
          </h1>

          <div className="grid w-full grid-cols-2 gap-3">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="text-xs text-zinc-400">Aciertos</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-zinc-100">
                {correctRounds}/{TOTAL_MATRIX_ROUNDS}
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="text-xs text-zinc-400">Máximo nivel</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-amber-300">
                {highestLevel.level}/{MATRIX_LEVELS.length}
              </div>
              <div className="mt-0.5 text-[11px] text-zinc-400">
                {highestLevel.rows}×{highestLevel.cols} · {highestLevel.targets}{' '}
                casillas
              </div>
            </div>
          </div>

          <div className="flex w-full gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleExitClick}
              className="flex-1 rounded-xl border border-zinc-700 px-4 py-2.5 text-sm font-medium text-zinc-300 transition hover:border-zinc-500 hover:bg-zinc-900 hover:text-zinc-100"
            >
              Volver
            </button>
            <button
              type="button"
              onClick={handlePlayAgain}
              className="flex-1 rounded-xl bg-zinc-100 px-4 py-2.5 text-sm font-medium text-zinc-950 transition hover:bg-white"
            >
              Jugar de nuevo
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-full flex-col items-center justify-center bg-black px-4 py-6">
      <div className="flex w-full max-w-[min(92vw,460px)] flex-col items-center gap-5">
        <header className="flex w-full items-center justify-between gap-2 text-xs sm:text-sm">
          <div className="flex items-center gap-2 text-zinc-400">
            <span>Memory Matrix</span>
            <span className="text-zinc-600">·</span>
            <span className="font-mono text-zinc-300">
              {levelConfig.rows}×{levelConfig.cols}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            {phase === 'input' && lowTimeSeconds !== null && (
              <span
                role="status"
                aria-live="polite"
                className="rounded-md border border-amber-500/50 bg-amber-950/50 px-2 py-0.5 font-mono text-xs font-medium text-amber-200"
              >
                {lowTimeSeconds} s
              </span>
            )}

            <span className="font-mono text-xs text-zinc-400">
              {phase === 'input'
                ? `${selectedCells.length}/${levelConfig.targets}`
                : `${levelConfig.targets} casillas`}
            </span>

            <span className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-xs text-zinc-200">
              {round.roundNumber}/{TOTAL_MATRIX_ROUNDS}
            </span>
          </div>
        </header>

        <div className="flex w-full items-center justify-center overflow-hidden py-1">
          <MatrixBoard
            roundKey={round.roundNumber}
            rows={levelConfig.rows}
            cols={levelConfig.cols}
            showDurationMs={levelConfig.showDurationMs}
            phase={phase}
            targets={round.pattern}
            selected={selectedCells}
            onSelectCell={handleSelectCell}
          />
        </div>

        <footer className="flex w-full items-center justify-end pt-1">
          <button
            type="button"
            onClick={handleExitClick}
            onBlur={resetConfirm}
            className={`rounded-lg border px-4 py-2 text-sm font-medium transition ${
              confirmingExit
                ? 'border-red-500/80 bg-red-950/60 text-red-100 hover:bg-red-950/80'
                : 'border-zinc-700 text-zinc-300 hover:border-red-500/60 hover:bg-red-950/30 hover:text-red-200'
            }`}
          >
            {confirmingExit ? '¿Confirmar salida?' : 'Salir'}
          </button>
        </footer>
      </div>
    </main>
  );
}
