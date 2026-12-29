export type ChessSoundType =
  | 'move'
  | 'capture'
  | 'castle'
  | 'check'
  | 'promotion'
  | 'gameEnd';

type WebkitAudioWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

interface WoodHitOptions {
  /** Duración del ruido filtrado inicial (clac) en segundos (~0.015–0.025) */
  clackDuration: number;
  /** Frecuencia central del filtro bandpass para el clac */
  clackFreq: number;
  /** Factor Q del bandpass del clac */
  clackQ: number;
  /** Volumen pico del clac */
  clackGain: number;
  /** Frecuencia inicial del cuerpo de madera (Hz) */
  bodyStartFreq: number;
  /** Frecuencia final del pitch drop del cuerpo de madera (Hz) */
  bodyEndFreq: number;
  /** Duración del cuerpo de madera en segundos (~0.045–0.060) */
  bodyDuration: number;
  /** Corte lowpass sobre el oscilador de cuerpo para eliminar aspereza sintética */
  bodyLowpassFreq: number;
  /** Volumen pico del cuerpo */
  bodyGain: number;
  /** Forma de onda del cuerpo */
  bodyType?: 'triangle' | 'sine';
}

let audioCtx: AudioContext | null = null;
let pinkNoiseBuffer: AudioBuffer | null = null;
let gestureListenerAttached = false;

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

/**
 * Genera y cachea un buffer corto de ruido rosa orgánico (filtro de Paul Kellet)
 * con fade-in de 1.5 ms para evitar clicks digitales.
 */
function getPinkNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (pinkNoiseBuffer && pinkNoiseBuffer.sampleRate === ctx.sampleRate) {
    return pinkNoiseBuffer;
  }

  const durationSeconds = 0.04;
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSeconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const channel = buffer.getChannelData(0);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;

  let peak = 0.001;
  for (let i = 0; i < length; i += 1) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const sample = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    channel[i] = sample;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
  }

  const fadeInSamples = Math.max(1, Math.floor(ctx.sampleRate * 0.0015));
  for (let i = 0; i < length; i += 1) {
    const norm = channel[i] / peak;
    const fadeIn = i < fadeInSamples ? i / fadeInSamples : 1;
    channel[i] = norm * fadeIn;
  }

  pinkNoiseBuffer = buffer;
  return buffer;
}

export function unlockChessAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {
      // Silencioso si el navegador aún requiere otro gesto del usuario
    });
  }
}

export function ensureAudioUnlockListeners(): void {
  if (typeof window === 'undefined' || gestureListenerAttached) return;
  gestureListenerAttached = true;

  const handleFirstGesture = () => {
    unlockChessAudio();
  };

  window.addEventListener('pointerdown', handleFirstGesture, {
    passive: true,
    capture: true,
  });
  window.addEventListener('keydown', handleFirstGesture, {
    passive: true,
    capture: true,
  });
}

/**
 * Variación orgánica mínima (±3%) para evitar repetición mecánica robótica.
 */
function subtleJitter(): number {
  return 0.97 + Math.random() * 0.06;
}

/**
 * Sintetiza un golpe de pieza de madera combinando:
 * 1) Capa de ruido rosa muy corto (~15–25 ms) filtrado en bandpass (clac inicial).
 * 2) Oscilador triangle/sine grave filtrado con pitch drop rápido (~45–60 ms) y
 *    envolvente exponencial suave sin clicks (cuerpo de madera).
 */
function triggerWoodHit(
  ctx: AudioContext,
  startTime: number,
  options: WoodHitOptions
): void {
  const jitter = subtleJitter();
  const clackDuration = options.clackDuration;
  const bodyDuration = options.bodyDuration;

  // 1) Capa de clac inicial (ruido rosa -> bandpass -> envolvente suave)
  const noise = ctx.createBufferSource();
  noise.buffer = getPinkNoiseBuffer(ctx);

  const bandpass = ctx.createBiquadFilter();
  bandpass.type = 'bandpass';
  bandpass.frequency.setValueAtTime(options.clackFreq * jitter, startTime);
  bandpass.Q.setValueAtTime(options.clackQ, startTime);

  const clackGain = ctx.createGain();
  clackGain.gain.setValueAtTime(0.0001, startTime);
  clackGain.gain.linearRampToValueAtTime(options.clackGain, startTime + 0.002);
  clackGain.gain.exponentialRampToValueAtTime(
    0.0001,
    startTime + clackDuration
  );

  noise.connect(bandpass);
  bandpass.connect(clackGain);
  clackGain.connect(ctx.destination);
  noise.start(startTime);
  noise.stop(startTime + clackDuration + 0.008);

  // 2) Capa de cuerpo de madera (oscilador grave -> lowpass -> pitch drop + envolvente suave)
  const osc = ctx.createOscillator();
  osc.type = options.bodyType ?? 'triangle';
  osc.frequency.setValueAtTime(options.bodyStartFreq * jitter, startTime);
  osc.frequency.exponentialRampToValueAtTime(
    Math.max(40, options.bodyEndFreq * jitter),
    startTime + bodyDuration
  );

  const bodyFilter = ctx.createBiquadFilter();
  bodyFilter.type = 'lowpass';
  bodyFilter.frequency.setValueAtTime(options.bodyLowpassFreq, startTime);
  bodyFilter.Q.setValueAtTime(0.7, startTime);

  const bodyGain = ctx.createGain();
  bodyGain.gain.setValueAtTime(0.0001, startTime);
  bodyGain.gain.linearRampToValueAtTime(options.bodyGain, startTime + 0.0035);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, startTime + bodyDuration);

  osc.connect(bodyFilter);
  bodyFilter.connect(bodyGain);
  bodyGain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + bodyDuration + 0.01);
}

/**
 * Nota cálida acústica (tipo marimba/madera resonante suavizada con lowpass),
 * sin ataque brusco ni timbre electrónico estridente.
 */
function triggerWarmAcousticNote(
  ctx: AudioContext,
  startTime: number,
  freq: number,
  duration: number,
  peakGain: number
): void {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, startTime);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(1200, freq * 2.4), startTime);
  filter.Q.setValueAtTime(0.6, startTime);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.012);
}

export function playChessSound(type: ChessSoundType): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const schedule = () => {
    try {
      const now = ctx.currentTime + 0.005;

      switch (type) {
        // Toque seco y cálido de madera
        case 'move':
          triggerWoodHit(ctx, now, {
            clackDuration: 0.018,
            clackFreq: 1180,
            clackQ: 1.9,
            clackGain: 0.22,
            bodyStartFreq: 215,
            bodyEndFreq: 84,
            bodyDuration: 0.05,
            bodyLowpassFreq: 520,
            bodyGain: 0.21,
            bodyType: 'triangle',
          });
          break;

        // Ataque ligeramente más brillante + cuerpo un poco más firme
        case 'capture':
          triggerWoodHit(ctx, now, {
            clackDuration: 0.022,
            clackFreq: 1720,
            clackQ: 1.5,
            clackGain: 0.3,
            bodyStartFreq: 240,
            bodyEndFreq: 74,
            bodyDuration: 0.058,
            bodyLowpassFreq: 640,
            bodyGain: 0.28,
            bodyType: 'triangle',
          });
          // Asentamiento secundario sutil de la pieza capturadora
          triggerWoodHit(ctx, now + 0.024, {
            clackDuration: 0.015,
            clackFreq: 980,
            clackQ: 2.1,
            clackGain: 0.11,
            bodyStartFreq: 185,
            bodyEndFreq: 70,
            bodyDuration: 0.048,
            bodyLowpassFreq: 460,
            bodyGain: 0.16,
            bodyType: 'sine',
          });
          break;

        // Doble toque de madera separado por ~80 ms (rey y torre)
        case 'castle':
          triggerWoodHit(ctx, now, {
            clackDuration: 0.018,
            clackFreq: 1080,
            clackQ: 1.9,
            clackGain: 0.2,
            bodyStartFreq: 205,
            bodyEndFreq: 80,
            bodyDuration: 0.048,
            bodyLowpassFreq: 490,
            bodyGain: 0.19,
            bodyType: 'triangle',
          });
          triggerWoodHit(ctx, now + 0.08, {
            clackDuration: 0.019,
            clackFreq: 1320,
            clackQ: 1.8,
            clackGain: 0.22,
            bodyStartFreq: 230,
            bodyEndFreq: 88,
            bodyDuration: 0.052,
            bodyLowpassFreq: 550,
            bodyGain: 0.21,
            bodyType: 'triangle',
          });
          break;

        // Golpe de madera + armónico sutil y corto (no estridente)
        case 'check':
          triggerWoodHit(ctx, now, {
            clackDuration: 0.02,
            clackFreq: 1420,
            clackQ: 1.7,
            clackGain: 0.24,
            bodyStartFreq: 225,
            bodyEndFreq: 82,
            bodyDuration: 0.052,
            bodyLowpassFreq: 560,
            bodyGain: 0.23,
            bodyType: 'triangle',
          });
          triggerWarmAcousticNote(ctx, now + 0.014, 523.25, 0.135, 0.06);
          triggerWarmAcousticNote(ctx, now + 0.018, 783.99, 0.095, 0.022);
          break;

        // Coronación: golpe de madera + acorde breve y cálido ascendente
        case 'promotion':
          triggerWoodHit(ctx, now, {
            clackDuration: 0.019,
            clackFreq: 1300,
            clackQ: 1.8,
            clackGain: 0.22,
            bodyStartFreq: 220,
            bodyEndFreq: 86,
            bodyDuration: 0.05,
            bodyLowpassFreq: 540,
            bodyGain: 0.2,
            bodyType: 'triangle',
          });
          triggerWarmAcousticNote(ctx, now + 0.022, 329.63, 0.16, 0.055);
          triggerWarmAcousticNote(ctx, now + 0.085, 493.88, 0.21, 0.06);
          break;

        // Fin de partida: golpe de madera + acorde cálido breve de dos notas
        case 'gameEnd':
          triggerWoodHit(ctx, now, {
            clackDuration: 0.02,
            clackFreq: 1120,
            clackQ: 1.9,
            clackGain: 0.21,
            bodyStartFreq: 205,
            bodyEndFreq: 78,
            bodyDuration: 0.056,
            bodyLowpassFreq: 500,
            bodyGain: 0.21,
            bodyType: 'triangle',
          });
          triggerWarmAcousticNote(ctx, now + 0.026, 261.63, 0.22, 0.055);
          triggerWarmAcousticNote(ctx, now + 0.072, 392.0, 0.25, 0.06);
          break;
      }
    } catch {
      // Silencioso si el contexto no permite reproducir en este instante
    }
  };

  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(schedule)
      .catch(() => {
        // Silencioso
      });
    return;
  }

  schedule();
}
