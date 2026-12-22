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

interface EvaluatedMove {
  move: Move;
  uci: string;
  isCheckmate: boolean;
  allowsMateIn1: boolean;
  netMaterialDelta: number;
  score: number;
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
const EXTENDED_CENTER_SQUARES = new Set(['c4', 'f4', 'c5', 'f5', 'c6', 'd6', 'e6', 'f6']);
const MAX_CANDIDATES_FOR_PROMPT = 20;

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
      'Juega con nivel principiante coherente (aprox. 900–1000 Elo). Elige jugadas naturales de desarrollo, control básico del centro y capturas obvias. Evita colgar tu dama o torres gratis en 1 jugada salvo imprecisiones menores propias de un principiante.',
    temperature: 0.55,
    thinkingBudget: 128,
    maxOutputTokens: 256,
  },
  medium: {
    stylePrompt:
      'Juega con nivel intermedio de club (aprox. 1500 Elo). Desarrolla piezas, protege tus piezas indefensas, evita regalar material y aprovecha tácticas claras de 1-2 jugadas.',
    temperature: 0.35,
    thinkingBudget: 512,
    maxOutputTokens: 768,
  },
  hard: {
    stylePrompt:
      'Juega al máximo nivel táctico y posicional posible. Antes de responder, aplica obligatoriamente esta lista de verificación: 1) Mates en 1 propios o amenazas de mate rival; 2) Piezas colgadas propias que debas defender y piezas rivales indefensas que puedas capturar; 3) Control del centro (d4, e4, d5, e5) y desarrollo activo de piezas; 4) Seguridad del rey y estructura de peones.',
    temperature: 0.05,
    thinkingBudget: 2048,
    maxOutputTokens: 2560,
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

function evaluateLegalMoves(fen: string, legalMoves: Move[]): EvaluatedMove[] {
  const probe = new Chess(fen);
  const evaluated: EvaluatedMove[] = [];

  for (const move of legalMoves) {
    const uci = toUci(move);
    const immediateGain =
      (move.captured ? PIECE_VALUES[move.captured] ?? 1 : 0) +
      (move.promotion ? (PIECE_VALUES[move.promotion] ?? 5) - 1 : 0);

    probe.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion,
    });

    const isCheckmate = probe.isCheckmate();
    const givesCheck = probe.inCheck();

    let allowsMateIn1 = false;
    let worstOpponentGain = 0;

    if (!isCheckmate) {
      const replies = probe.moves({ verbose: true });
      for (const reply of replies) {
        if (reply.san.endsWith('#')) {
          allowsMateIn1 = true;
          break;
        }
        const replyGain =
          (reply.captured ? PIECE_VALUES[reply.captured] ?? 1 : 0) +
          (reply.promotion ? (PIECE_VALUES[reply.promotion] ?? 5) - 1 : 0);
        if (replyGain > worstOpponentGain) {
          worstOpponentGain = replyGain;
        }
      }
    }

    probe.undo();

    const netMaterialDelta = isCheckmate
      ? 100
      : immediateGain - worstOpponentGain;

    let score = netMaterialDelta * 10;
    if (isCheckmate) score += 10000;
    if (allowsMateIn1) score -= 9000;
    if (givesCheck) score += 1.5;
    if (CENTER_SQUARES.has(move.to)) score += 1.2;
    else if (EXTENDED_CENTER_SQUARES.has(move.to)) score += 0.5;
    if (move.isKingsideCastle() || move.isQueensideCastle()) score += 1.5;
    if ((move.piece === 'n' || move.piece === 'b') && move.from[1] === '8') {
      score += 0.8;
    }

    evaluated.push({
      move,
      uci,
      isCheckmate,
      allowsMateIn1,
      netMaterialDelta,
      score,
    });
  }

  evaluated.sort((a, b) => b.score - a.score);
  return evaluated;
}

function filterCandidatesForPrompt(
  evaluated: EvaluatedMove[],
  difficulty: AiDifficulty
): { instantMove?: Move; candidates: EvaluatedMove[] } {
  if (evaluated.length === 1) {
    return { instantMove: evaluated[0].move, candidates: evaluated };
  }

  if (difficulty === 'easy') {
    // En Fácil mantenemos variedad natural pero filtramos colgar la dama gratis o mate en 1 si hay alternativas
    const reasonable = evaluated.filter(
      (entry) => !entry.allowsMateIn1 && entry.netMaterialDelta > -7
    );
    const pool = reasonable.length > 0 ? reasonable : evaluated;
    return { candidates: pool };
  }

  // En Medio y Difícil: mate en 1 inmediato sin esperar llamada de red
  const mateIn1 = evaluated.find((entry) => entry.isCheckmate);
  if (mateIn1) {
    return { instantMove: mateIn1.move, candidates: [mateIn1] };
  }

  // Filtrar jugadas que permiten mate en 1 rival
  const noMateAllowed = evaluated.filter((entry) => !entry.allowsMateIn1);
  const safeFromMate = noMateAllowed.length > 0 ? noMateAllowed : evaluated;

  // Filtrar blunders evidentes de material (perder pieza menor, torre o dama limpiamente en 1 jugada)
  const noMaterialBlunder = safeFromMate.filter(
    (entry) => entry.netMaterialDelta > -3
  );
  const filtered =
    noMaterialBlunder.length > 0 ? noMaterialBlunder : safeFromMate;

  return {
    candidates: filtered.slice(0, MAX_CANDIDATES_FOR_PROMPT),
  };
}

function chooseFallbackMove(
  candidates: EvaluatedMove[],
  difficulty: AiDifficulty
): Move {
  if (candidates.length === 1) {
    return candidates[0].move;
  }

  if (difficulty === 'easy') {
    const topSlice = candidates.slice(0, Math.min(8, candidates.length));
    const index = Math.floor(Math.random() * topSlice.length);
    return topSlice[index].move;
  }

  const bestScore = candidates[0].score;
  const bestTier = candidates.filter((entry) => entry.score >= bestScore - 0.5);
  const index = Math.floor(Math.random() * bestTier.length);
  return bestTier[index].move;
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

    const evaluated = evaluateLegalMoves(request.fen, legalMoves);
    const { instantMove, candidates } = filterCandidatesForPrompt(
      evaluated,
      request.difficulty
    );

    if (instantMove) {
      return {
        from: instantMove.from,
        to: instantMove.to,
        promotion: toPromotionPiece(instantMove.promotion),
        usedFallback: false,
        latencyMs: Date.now() - startedAt,
      };
    }

    const candidateMap = new Map<string, Move>();
    const candidateUciList: string[] = [];
    for (const entry of candidates) {
      candidateMap.set(entry.uci, entry.move);
      candidateUciList.push(entry.uci);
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
        candidateUciList,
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
        ? candidateMap.get(callResult.uci)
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

    const fallback = chooseFallbackMove(candidates, request.difficulty);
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
    candidateUciList: string[];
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
        ? `\nTu respuesta anterior ("${params.invalidMoveFeedback}") no está en la lista permitida. Debes elegir EXACTAMENTE una jugada de la lista proporcionada.`
        : '';

      const userPrompt = [
        `Posición actual (FEN): ${params.fen}`,
        'Juegas con piezas negras (b).',
        `Jugadas legales candidatas en formato UCI (ordenadas por prioridad táctica; elige exactamente una): ${params.candidateUciList.join(', ')}`,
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
