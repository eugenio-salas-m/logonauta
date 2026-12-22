import { Chess, type Move } from 'chess.js';
import type { AiDifficulty, PromotionPiece } from '../types/socket.js';
import { logger } from '../utils/logger.js';

export interface GeminiAgentConfig {
  apiKey: string;
  model: string;
  timeoutMs: number;
  baseUrl: string;
}

export interface AiMoveRequest {
  roomId: string;
  fen: string;
  difficulty: AiDifficulty;
  signal: AbortSignal;
}

export interface AiMoveResult {
  from: string;
  to: string;
  promotion?: PromotionPiece;
  usedFallback: boolean;
  fallbackReason?: string;
  latencyMs: number;
}

interface GeminiResponsePart {
  text?: string;
  thought?: boolean;
}

interface GeminiApiResponse {
  candidates?: Array<{
    content?: {
      parts?: GeminiResponsePart[];
    };
  }>;
}

const PIECE_VALUES: Record<string, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5']);

const DIFFICULTY_INSTRUCTIONS: Record<
  AiDifficulty,
  {
    stylePrompt: string;
    temperature: number;
    thinkingBudget: number;
    maxOutputTokens: number;
  }
> = {
  easy: {
    stylePrompt:
      'Juega con nivel principiante (aprox. 800 Elo). Elige jugadas legales simples y naturales sin buscar tácticas profundas.',
    temperature: 0.9,
    thinkingBudget: 0,
    maxOutputTokens: 128,
  },
  medium: {
    stylePrompt:
      'Juega con nivel intermedio de club (aprox. 1500 Elo). Desarrolla piezas, evita regalar material y aprovecha tácticas claras de 1-2 jugadas.',
    temperature: 0.4,
    thinkingBudget: 256,
    maxOutputTokens: 512,
  },
  hard: {
    stylePrompt:
      'Juega al máximo nivel táctico y posicional posible. Evalúa amenazas, capturas, seguridad del rey y actividad de piezas antes de responder.',
    temperature: 0.1,
    thinkingBudget: 1024,
    maxOutputTokens: 1536,
  },
};

function toUci(move: Move): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

function toPromotionPiece(value: string | undefined): PromotionPiece | undefined {
  if (value === 'q' || value === 'r' || value === 'b' || value === 'n') {
    return value;
  }
  return undefined;
}

function chooseFallbackMove(
  fen: string,
  legalMoves: Move[],
  difficulty: AiDifficulty
): Move {
  if (difficulty === 'easy' || legalMoves.length === 1) {
    const index = Math.floor(Math.random() * legalMoves.length);
    return legalMoves[index];
  }

  let bestScore = Number.NEGATIVE_INFINITY;
  let bestCandidates: Move[] = [];

  for (const move of legalMoves) {
    let score = 0;

    if (move.captured) {
      const capturedVal = PIECE_VALUES[move.captured] ?? 1;
      const attackerVal = PIECE_VALUES[move.piece] ?? 1;
      score += capturedVal * 10 - attackerVal;
    }

    if (move.promotion) {
      score += (PIECE_VALUES[move.promotion] ?? 5) * 10;
    }

    if (CENTER_SQUARES.has(move.to)) {
      score += 2;
    }

    const probe = new Chess(fen);
    probe.move({ from: move.from, to: move.to, promotion: move.promotion });
    if (probe.isCheckmate()) {
      score += 10000;
    } else if (probe.inCheck()) {
      score += 4;
    }

    if (score > bestScore) {
      bestScore = score;
      bestCandidates = [move];
    } else if (score === bestScore) {
      bestCandidates.push(move);
    }
  }

  const index = Math.floor(Math.random() * bestCandidates.length);
  return bestCandidates[index];
}

function extractMoveFromGeminiJson(data: GeminiApiResponse): string | null {
  const parts = data.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;

  const textPart =
    parts.find((part) => !part.thought && typeof part.text === 'string') ??
    parts.find((part) => typeof part.text === 'string');

  if (!textPart?.text) return null;

  try {
    const parsed = JSON.parse(textPart.text) as Record<string, unknown>;
    if (typeof parsed.move !== 'string') return null;
    return parsed.move.trim().toLowerCase();
  } catch {
    return null;
  }
}

export class GeminiChessAgent {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;

  constructor(config: GeminiAgentConfig) {
    this.apiKey = config.apiKey;
    this.model = config.model;
    this.timeoutMs = config.timeoutMs;
    this.baseUrl = config.baseUrl;
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  getModelName(): string {
    return this.model;
  }

  async chooseMove(request: AiMoveRequest): Promise<AiMoveResult> {
    const startedAt = Date.now();
    const chess = new Chess(request.fen);
    const legalMoves = chess.moves({ verbose: true });

    if (legalMoves.length === 0) {
      throw new Error('NO_LEGAL_MOVES');
    }

    const legalMap = new Map<string, Move>();
    const legalUciList: string[] = [];
    for (const move of legalMoves) {
      const uci = toUci(move);
      legalMap.set(uci, move);
      legalUciList.push(uci);
    }

    const deadlineAt = startedAt + this.timeoutMs;
    let lastFallbackReason = 'api_error';
    let invalidMoveFeedback: string | undefined;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (request.signal.aborted) {
        throw createAbortError();
      }

      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 300) {
        lastFallbackReason = 'timeout';
        break;
      }

      const callResult = await this.callGeminiOnce({
        fen: request.fen,
        difficulty: request.difficulty,
        legalUciList,
        invalidMoveFeedback,
        timeoutMs: remainingMs,
        callerSignal: request.signal,
      });

      if (callResult.abortedByCaller) {
        throw createAbortError();
      }

      if (callResult.errorReason) {
        lastFallbackReason = callResult.errorReason;
        break;
      }

      const selectedMove = callResult.uci
        ? legalMap.get(callResult.uci)
        : undefined;

      if (selectedMove) {
        return {
          from: selectedMove.from,
          to: selectedMove.to,
          promotion: toPromotionPiece(selectedMove.promotion),
          usedFallback: false,
          latencyMs: Date.now() - startedAt,
        };
      }

      lastFallbackReason = 'illegal_move';
      invalidMoveFeedback = callResult.uci ?? 'vacío';
      if (deadlineAt - Date.now() < 2500) {
        break;
      }
    }

    if (request.signal.aborted) {
      throw createAbortError();
    }

    const fallback = chooseFallbackMove(
      request.fen,
      legalMoves,
      request.difficulty
    );
    const latencyMs = Date.now() - startedAt;

    logger.warning(
      'AI_MOVE_FALLBACK',
      'Se aplicó jugada legal de respaldo para el agente IA',
      {
        roomId: request.roomId,
        difficulty: request.difficulty,
        model: this.model,
        reason: lastFallbackReason,
        latencyMs,
      }
    );

    return {
      from: fallback.from,
      to: fallback.to,
      promotion: toPromotionPiece(fallback.promotion),
      usedFallback: true,
      fallbackReason: lastFallbackReason,
      latencyMs,
    };
  }

  private async callGeminiOnce(params: {
    fen: string;
    difficulty: AiDifficulty;
    legalUciList: string[];
    invalidMoveFeedback?: string;
    timeoutMs: number;
    callerSignal: AbortSignal;
  }): Promise<{
    uci?: string;
    errorReason?: 'timeout' | 'api_error' | 'invalid_json';
    abortedByCaller?: boolean;
  }> {
    const profile = DIFFICULTY_INSTRUCTIONS[params.difficulty];
    const requestController = new AbortController();
    let timedOut = false;

    const onCallerAbort = () => {
      requestController.abort();
    };
    params.callerSignal.addEventListener('abort', onCallerAbort, { once: true });

    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      requestController.abort();
    }, params.timeoutMs);

    try {
      const retryNote = params.invalidMoveFeedback
        ? `\nTu respuesta anterior ("${params.invalidMoveFeedback}") no es válida. Debes elegir EXACTAMENTE una jugada de la lista legal.`
        : '';

      const userPrompt = [
        `Posición actual (FEN): ${params.fen}`,
        'Juegas con piezas negras (b).',
        `Jugadas legales en formato UCI (elige exactamente una): ${params.legalUciList.join(', ')}`,
        'Responde únicamente en JSON con el formato {"move": "<uci>"}.',
        retryNote,
      ]
        .filter(Boolean)
        .join('\n');

      const generationConfig: Record<string, unknown> = {
        temperature: profile.temperature,
        maxOutputTokens: profile.maxOutputTokens,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            move: { type: 'STRING' },
          },
          required: ['move'],
        },
      };

      if (/^gemini-2\.5/i.test(this.model)) {
        generationConfig.thinkingConfig = {
          thinkingBudget: profile.thinkingBudget,
        };
      }

      const endpoint = `${this.baseUrl}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [
              {
                text: `Eres un motor de ajedrez jugando con negras. ${profile.stylePrompt} Debes elegir siempre una jugada exacta de la lista UCI proporcionada.`,
              },
            ],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: userPrompt }],
            },
          ],
          generationConfig,
        }),
        signal: requestController.signal,
      });

      if (!response.ok) {
        return { errorReason: 'api_error' };
      }

      const data = (await response.json()) as GeminiApiResponse;
      const uci = extractMoveFromGeminiJson(data);
      if (!uci) {
        return { errorReason: 'invalid_json' };
      }

      return { uci };
    } catch {
      if (params.callerSignal.aborted) {
        return { abortedByCaller: true };
      }
      if (timedOut) {
        return { errorReason: 'timeout' };
      }
      return { errorReason: 'api_error' };
    } finally {
      clearTimeout(timeoutHandle);
      params.callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}

function createAbortError(): Error {
  const err = new Error('AI_ABORTED');
  err.name = 'AbortError';
  return err;
}
