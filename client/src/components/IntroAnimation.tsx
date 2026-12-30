import { useEffect, useState } from 'react';

interface IntroAnimationProps {
  onComplete: () => void;
}

const FADE_OUT_START_MS = 7900;
const COMPLETE_MS = 8650;
const REDUCED_FADE_OUT_MS = 1000;
const REDUCED_COMPLETE_MS = 1250;

export function IntroAnimation({ onComplete }: IntroAnimationProps) {
  const [fadingOut, setFadingOut] = useState(false);

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const fadeDelay = prefersReducedMotion
      ? REDUCED_FADE_OUT_MS
      : FADE_OUT_START_MS;
    const endDelay = prefersReducedMotion ? REDUCED_COMPLETE_MS : COMPLETE_MS;

    const fadeTimer = window.setTimeout(() => {
      setFadingOut(true);
    }, fadeDelay);

    const completeTimer = window.setTimeout(() => {
      onComplete();
    }, endDelay);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(completeTimer);
    };
  }, [onComplete]);

  return (
    <main
      aria-label="Presentación de Logonauta"
      className={`flex min-h-full flex-col items-center justify-center bg-black px-6 py-8 select-none ${
        fadingOut ? 'intro-fade-out' : ''
      }`}
    >
      <div className="flex flex-col items-center gap-10">
        <h1 className="intro-title text-4xl font-medium tracking-[0.14em] text-white sm:text-5xl">
          Logonauta
        </h1>

        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 100 100"
          className="h-40 w-40 overflow-visible sm:h-44 sm:w-44"
          role="img"
          aria-label="Logotipo de Logonauta"
        >
          {/* Pieza 2 (Paso 3): apilada debajo en el DOM SVG para enmarcar sin cubrir la pieza celeste */}
          <circle
            className="intro-piece-white"
            cx="50"
            cy="50"
            r="46"
            fill="#FFFFFF"
          />

          {/* Pieza 1 (Paso 2): círculo celeste */}
          <circle
            className="intro-piece-blue"
            cx="42"
            cy="58"
            r="28"
            fill="#0EA5E9"
          />

          {/* Pieza 3 (Paso 4): puntero/haz con astro naranja */}
          <g className="intro-piece-orange">
            <polygon points="37,53 75,15 86,26 48,64" fill="#F97316" />
            <circle cx="79" cy="22" r="11" fill="#F97316" />
          </g>

          {/* Núcleo central blanco que aparece al encajar la Pieza 3 */}
          <circle
            className="intro-piece-core"
            cx="42"
            cy="58"
            r="11"
            fill="#FFFFFF"
          />
        </svg>

        <div className="flex flex-col items-center gap-3 text-xl tracking-wide sm:flex-row sm:gap-8 sm:text-2xl">
          <span className="intro-word-memorizacion font-medium text-[#0EA5E9]">
            Memorización
          </span>
          <span className="intro-word-abstraccion font-medium text-white">
            Abstracción
          </span>
          <span className="intro-word-creacion font-medium text-[#F97316]">
            Creación
          </span>
        </div>
      </div>
    </main>
  );
}
