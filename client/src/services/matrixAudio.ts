export type MatrixSoundType =
  | 'multiselect'
  | 'select'
  | 'lowTime'
  | 'berserk'
  | 'error'
  | 'check'
  | 'gameEnd';

type WebkitAudioWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

export const MATRIX_AUDIO_URLS: Record<MatrixSoundType, string> = {
  multiselect: '/audio/multiselect.mp3',
  select: '/audio/select.mp3',
  lowTime: '/audio/low-time.mp3',
  berserk: '/audio/berserk.mp3',
  error: '/audio/error.mp3',
  check: '/audio/check.mp3',
  gameEnd: '/audio/game-end.mp3',
};

let audioCtx: AudioContext | null = null;
let preloadStarted = false;
const sampleBuffers = new Map<MatrixSoundType, AudioBuffer>();

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (audioCtx) return audioCtx;

  const Ctor =
    window.AudioContext ?? (window as WebkitAudioWindow).webkitAudioContext;
  if (!Ctor) return null;

  try {
    audioCtx = new Ctor();
    return audioCtx;
  } catch {
    return null;
  }
}

async function loadSample(
  ctx: AudioContext,
  type: MatrixSoundType,
  url: string
): Promise<void> {
  try {
    const response = await fetch(url);
    if (!response.ok) return;

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('text/html')) return;

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength === 0) return;

    const decoded = await ctx.decodeAudioData(arrayBuffer);
    sampleBuffers.set(type, decoded);
  } catch {
    // Manejo silencioso para nunca interrumpir el juego
  }
}

function preloadMatrixAudio(ctx: AudioContext): void {
  if (preloadStarted || typeof fetch !== 'function') return;
  preloadStarted = true;

  const entries = Object.entries(MATRIX_AUDIO_URLS) as Array<
    [MatrixSoundType, string]
  >;
  for (const [type, url] of entries) {
    void loadSample(ctx, type, url);
  }
}

export function unlockMatrixAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {
      // Silencioso si el navegador aún bloquea autoplay
    });
  }

  preloadMatrixAudio(ctx);
}

function playFallbackHtmlAudio(url: string): void {
  if (typeof Audio === 'undefined') return;
  try {
    const audio = new Audio(url);
    audio.volume = 0.8;
    void audio.play().catch(() => {
      // Silencioso
    });
  } catch {
    // Silencioso
  }
}

export function playMatrixSound(type: MatrixSoundType): void {
  const ctx = getAudioContext();
  const url = MATRIX_AUDIO_URLS[type];

  if (!ctx) {
    playFallbackHtmlAudio(url);
    return;
  }

  preloadMatrixAudio(ctx);

  const trigger = () => {
    try {
      const buffer = sampleBuffers.get(type);
      if (!buffer) {
        playFallbackHtmlAudio(url);
        return;
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.85, ctx.currentTime);

      source.connect(gain);
      gain.connect(ctx.destination);
      source.start(ctx.currentTime);
    } catch {
      // Silencioso
    }
  };

  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(trigger)
      .catch(() => {
        // Silencioso
      });
    return;
  }

  trigger();
}
