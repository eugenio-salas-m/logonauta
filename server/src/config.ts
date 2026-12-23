import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const config = {
  host: '0.0.0.0',
  port: parsePositiveInt(process.env.PORT, 8080),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  clientOrigin: process.env.CLIENT_ORIGIN ?? 'http://localhost:5173',
  inactivityWarningMs: parsePositiveInt(
    process.env.INACTIVITY_WARNING_MS,
    30 * 60 * 1000
  ),
  inactivityCloseGraceMs: parsePositiveInt(
    process.env.INACTIVITY_CLOSE_GRACE_MS,
    2 * 60 * 1000
  ),
  reconnectGraceMs: parsePositiveInt(
    process.env.RECONNECT_GRACE_MS,
    20 * 1000
  ),
  maxActiveRooms: parsePositiveInt(process.env.MAX_ACTIVE_ROOMS, 500),
  maxConcurrentAnalyses: parsePositiveInt(
    process.env.MAX_CONCURRENT_ANALYSES,
    10
  ),
  geminiApiKey: (process.env.GEMINI_API_KEY ?? '').trim(),
  geminiModel:
    (process.env.GEMINI_MODEL ?? 'gemini-2.5-flash').trim() ||
    'gemini-2.5-flash',
  geminiTimeoutMs: parsePositiveInt(process.env.GEMINI_TIMEOUT_MS, 20 * 1000),
  geminiBaseUrl: (
    process.env.GEMINI_BASE_URL ?? 'https://generativelanguage.googleapis.com'
  ).replace(/\/+$/, ''),
  clientDistPath:
    process.env.CLIENT_DIST_PATH ??
    path.resolve(__dirname, '../../client/dist'),
} as const;
