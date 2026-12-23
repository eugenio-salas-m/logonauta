import type {
  AiDifficulty,
  CriticalMomentInput,
  GameAnalysisMistake,
  GameAnalysisResult,
  GameResult,
  MistakeSeverity,
  OpponentType,
  PieceColor,
  RecordedMove,
} from '../types/socket.js';
import { logger } from '../utils/logger.js';

export interface GeminiAnalyzerConfig {
  apiKey: string;
  model: string;
  timeoutMs: number;
  baseUrl: string;
}

export interface GameAnalyzeRequest {
  roomId: string;
  playerColor: PieceColor;
  opponentType: OpponentType;
  aiDifficulty?: AiDifficulty;
  result?: GameResult;
  moves: RecordedMove[];
  criticalMoments: CriticalMomentInput[];
  signal: AbortSignal;
}

export interface GameAnalyzeOutcome {
  analysis: GameAnalysisResult;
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

const VALID_SEVERITIES = new Set<MistakeSeverity>([
  'inaccuracy',
  'mistake',
  'blunder',
]);

const SEVERITY_LABELS: Record<MistakeSeverity, string> = {
  inaccuracy: 'Imprecisión',
  mistake: 'Error',
  blunder: 'Error grave',
};

function formatCompactMoves(moves: RecordedMove[]): string {
  const parts: string[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    const whiteMove = moves[i];
    const blackMove = moves[i + 1];
    if (blackMove) {
      parts.push(`${whiteMove.moveNumber}. ${whiteMove.san} ${blackMove.san}`);
    } else {
      parts.push(`${whiteMove.moveNumber}. ${whiteMove.san}`);
    }
  }
  return parts.join(' ');
}

function formatResultText(result?: GameResult): string {
  if (!result) return 'Partida finalizada';
  switch (result.reason) {
    case 'checkmate':
      return result.winner === 'w'
        ? 'Jaque mate a favor de blancas'
        : 'Jaque mate a favor de negras';
    case 'stalemate':
      return 'Tablas por ahogado';
    case 'threefold':
      return 'Tablas por triple repetición';
    case 'insufficient_material':
      return 'Tablas por material insuficiente';
    case 'draw':
      return 'Tablas';
  }
}

function buildLocalFallbackAnalysis(
  request: GameAnalyzeRequest
): GameAnalysisResult {
  const sideLabel = request.playerColor === 'w' ? 'blancas' : 'negras';
  const resultLabel = formatResultText(request.result);
  const totalFullMoves = Math.max(1, Math.ceil(request.moves.length / 2));

  if (request.criticalMoments.length === 0) {
    return {
      summary: `${resultLabel} tras ${totalFullMoves} jugadas. Con ${sideLabel} mantuviste una partida sólida sin errores tácticos graves detectados por el motor.`,
      weaknesses: [
        'No se detectaron errores tácticos graves; enfócate en coordinar mejor tus piezas en el medio juego y afinar la técnica en finales.',
      ],
      keyMistakes: [],
    };
  }

  const blunders = request.criticalMoments.filter(
    (m) => m.severity === 'blunder'
  ).length;
  const mistakes = request.criticalMoments.filter(
    (m) => m.severity === 'mistake'
  ).length;
  const inaccuracies = request.criticalMoments.filter(
    (m) => m.severity === 'inaccuracy'
  ).length;

  const summaryParts = [
    `${resultLabel} en ${totalFullMoves} jugadas (resumen técnico desde ${sideLabel}).`,
    `Se detectaron ${request.criticalMoments.length} momentos clave`,
  ];
  const counts: string[] = [];
  if (blunders > 0) counts.push(`${blunders} error(es) grave(s)`);
  if (mistakes > 0) counts.push(`${mistakes} error(es)`);
  if (inaccuracies > 0) counts.push(`${inaccuracies} imprecisión(es)`);
  if (counts.length > 0) {
    summaryParts.push(`(${counts.join(', ')}).`);
  }

  const weaknesses: string[] = [];
  if (blunders > 0) {
    weaknesses.push(
      'Hubo pérdidas tácticas fuertes en una jugada; antes de mover conviene revisar qué piezas quedan sin defensa y qué amenazas tiene el rival.'
    );
  }
  if (mistakes > 0 || inaccuracies > 0) {
    weaknesses.push(
      'Algunas jugadas cedieron iniciativa o material frente a opciones más seguras y activas.'
    );
  }
  if (weaknesses.length === 0) {
    weaknesses.push(
      'Revisa las alternativas sugeridas en las posiciones críticas para ganar mayor precisión.'
    );
  }

  const keyMistakes: GameAnalysisMistake[] = request.criticalMoments.map(
    (moment) => ({
      moveNumber: moment.moveNumber,
      playedMove: moment.playedMove,
      pieceName: moment.pieceName,
      from: moment.from,
      to: moment.to,
      bestMove: moment.bestMove,
      bestPieceName: moment.bestPieceName,
      bestFrom: moment.bestFrom,
      bestTo: moment.bestTo,
      severity: moment.severity,
      risk: `${SEVERITY_LABELS[moment.severity]}: mover ${moment.pieceName} desde ${moment.from} hacia ${moment.to} cedió ventaja importante (aprox. ${(moment.cpLoss / 100).toFixed(1)} peones; evaluación de ${moment.evalBefore} a ${moment.evalAfter}).`,
      betterOption: `Mover ${moment.bestPieceName} desde ${moment.bestFrom} hacia ${moment.bestTo} mantenía una posición más sólida y evitaba esa pérdida.`,
    })
  );

  return {
    summary: summaryParts.join(' '),
    weaknesses,
    keyMistakes,
  };
}

function parseGeminiAnalysis(
  data: GeminiApiResponse,
  criticalMoments: CriticalMomentInput[]
): GameAnalysisResult | null {
  const parts = data.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;

  const textPart =
    parts.find((part) => !part.thought && typeof part.text === 'string') ??
    parts.find((part) => typeof part.text === 'string');

  if (!textPart?.text) return null;

  try {
    const parsed = JSON.parse(textPart.text) as Record<string, unknown>;
    if (typeof parsed.summary !== 'string' || !parsed.summary.trim()) {
      return null;
    }

    const weaknesses = Array.isArray(parsed.weaknesses)
      ? parsed.weaknesses
          .filter(
            (item): item is string =>
              typeof item === 'string' && item.trim().length > 0
          )
          .map((item) => item.trim())
          .slice(0, 5)
      : [];

    const rawMistakes = Array.isArray(parsed.keyMistakes)
      ? parsed.keyMistakes
      : [];

    const keyMistakes: GameAnalysisMistake[] = [];
    for (let idx = 0; idx < rawMistakes.length; idx += 1) {
      const item = rawMistakes[idx];
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;

      const moveNumber =
        typeof obj.moveNumber === 'number' && Number.isFinite(obj.moveNumber)
          ? Math.max(1, Math.round(obj.moveNumber))
          : (criticalMoments[idx]?.moveNumber ?? 1);

      const matchedSource =
        criticalMoments.find((m) => m.moveNumber === moveNumber) ??
        criticalMoments[idx];

      const playedMove =
        matchedSource?.playedMove ??
        (typeof obj.playedMove === 'string' ? obj.playedMove.trim() : '');
      const pieceName =
        matchedSource?.pieceName ??
        (typeof obj.pieceName === 'string' ? obj.pieceName.trim() : 'Pieza');
      const from =
        matchedSource?.from ??
        (typeof obj.from === 'string' ? obj.from.trim() : '');
      const to =
        matchedSource?.to ??
        (typeof obj.to === 'string' ? obj.to.trim() : '');
      const bestMove =
        matchedSource?.bestMove ??
        (typeof obj.bestMove === 'string' ? obj.bestMove.trim() : '');
      const bestPieceName =
        matchedSource?.bestPieceName ??
        (typeof obj.bestPieceName === 'string'
          ? obj.bestPieceName.trim()
          : 'Pieza');
      const bestFrom =
        matchedSource?.bestFrom ??
        (typeof obj.bestFrom === 'string' ? obj.bestFrom.trim() : '');
      const bestTo =
        matchedSource?.bestTo ??
        (typeof obj.bestTo === 'string' ? obj.bestTo.trim() : '');

      const risk = typeof obj.risk === 'string' ? obj.risk.trim() : '';
      const betterOption =
        typeof obj.betterOption === 'string' ? obj.betterOption.trim() : '';

      const severity: MistakeSeverity =
        matchedSource?.severity ??
        (typeof obj.severity === 'string' &&
        VALID_SEVERITIES.has(obj.severity as MistakeSeverity)
          ? (obj.severity as MistakeSeverity)
          : 'mistake');

      if (playedMove && bestMove && risk && betterOption) {
        keyMistakes.push({
          moveNumber,
          playedMove,
          pieceName,
          from,
          to,
          bestMove,
          bestPieceName,
          bestFrom,
          bestTo,
          severity,
          risk,
          betterOption,
        });
      }
    }

    return {
      summary: parsed.summary.trim(),
      weaknesses,
      keyMistakes: keyMistakes.slice(0, 5),
    };
  } catch {
    return null;
  }
}

export class GeminiGameAnalyzer {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;

  constructor(config: GeminiAnalyzerConfig) {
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

  async analyzeGame(request: GameAnalyzeRequest): Promise<GameAnalyzeOutcome> {
    const startedAt = Date.now();

    if (request.signal.aborted) {
      throw createAbortError();
    }

    if (!this.isConfigured()) {
      const latencyMs = Date.now() - startedAt;
      logger.warning(
        'GAME_ANALYZE_FALLBACK',
        'GEMINI_API_KEY no configurada; devolviendo diagnóstico técnico local',
        { roomId: request.roomId, reason: 'not_configured', latencyMs }
      );
      return {
        analysis: buildLocalFallbackAnalysis(request),
        usedFallback: true,
        fallbackReason: 'not_configured',
        latencyMs,
      };
    }

    const requestController = new AbortController();
    let timedOut = false;

    const onCallerAbort = () => {
      requestController.abort();
    };
    request.signal.addEventListener('abort', onCallerAbort, { once: true });

    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      requestController.abort();
    }, this.timeoutMs);

    try {
      const sideLabel = request.playerColor === 'w' ? 'Blancas' : 'Negras';
      const opponentLabel =
        request.opponentType === 'ai'
          ? `Stockfish (${request.aiDifficulty ?? 'medium'})`
          : 'Jugador humano';

      const momentsBlock =
        request.criticalMoments.length > 0
          ? request.criticalMoments
              .map(
                (m, idx) =>
                  `${idx + 1}. Jugada ${m.moveNumber} (${m.color === 'w' ? 'Blancas' : 'Negras'}): movió ${m.pieceName} desde ${m.from} hacia ${m.to} (SAN: ${m.playedMove}). Mejor alternativa según Stockfish: ${m.bestPieceName} desde ${m.bestFrom} hacia ${m.bestTo} (SAN: ${m.bestMove}). Severidad: ${m.severity}, pérdida: ${m.cpLoss} cp (evaluación ${m.evalBefore} -> ${m.evalAfter}).`
              )
              .join('\n')
          : 'Stockfish no detectó caídas tácticas mayores a 50 centipeones.';

      const userPrompt = [
        `Jugador analizado: ${sideLabel} (contra ${opponentLabel}).`,
        `Resultado: ${formatResultText(request.result)}.`,
        `Secuencia completa de jugadas (${request.moves.length} medias jugadas): ${formatCompactMoves(request.moves)}`,
        'Momentos críticos detectados por Stockfish:',
        momentsBlock,
        'Instrucciones de redacción:',
        '- Escribe todo en español claro, natural y cotidiano, evitando jerga críptica y sin depender de notación SAN (nombra siempre las piezas en español y sus casillas, por ejemplo: "Caballo desde g1 hacia f3").',
        '- En cada elemento de keyMistakes:',
        '  * "risk": explica en 1-2 frases claras qué provocó mover esa pieza (por ejemplo: dejó una pieza indefensa, debilitó el rey, perdió material o permitió una táctica rival).',
        '  * "betterOption": explica en 1-2 frases simples por qué era mejor mover la pieza recomendada desde su casilla origen hacia su casilla destino.',
      ].join('\n\n');

      const generationConfig: Record<string, unknown> = {
        temperature: 0.3,
        maxOutputTokens: 2048,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            summary: { type: 'STRING' },
            weaknesses: {
              type: 'ARRAY',
              items: { type: 'STRING' },
            },
            keyMistakes: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  moveNumber: { type: 'INTEGER' },
                  playedMove: { type: 'STRING' },
                  pieceName: { type: 'STRING' },
                  from: { type: 'STRING' },
                  to: { type: 'STRING' },
                  bestMove: { type: 'STRING' },
                  bestPieceName: { type: 'STRING' },
                  bestFrom: { type: 'STRING' },
                  bestTo: { type: 'STRING' },
                  severity: {
                    type: 'STRING',
                    enum: ['inaccuracy', 'mistake', 'blunder'],
                  },
                  risk: { type: 'STRING' },
                  betterOption: { type: 'STRING' },
                },
                required: [
                  'moveNumber',
                  'playedMove',
                  'pieceName',
                  'from',
                  'to',
                  'bestMove',
                  'bestPieceName',
                  'bestFrom',
                  'bestTo',
                  'severity',
                  'risk',
                  'betterOption',
                ],
              },
            },
          },
          required: ['summary', 'weaknesses', 'keyMistakes'],
        },
      };

      if (/^gemini-2\.5/i.test(this.model)) {
        generationConfig.thinkingConfig = {
          thinkingBudget: 512,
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
                text: 'Eres un entrenador de ajedrez cercano, claro y pedagógico que responde exclusivamente en español cotidiano y en JSON válido. Nunca uses jerga críptica ni dependas de notación algebraica SAN: indica siempre qué pieza se movió, desde qué casilla y hacia qué casilla (ej. "Caballo desde g1 hacia f3"), cuál fue el riesgo o error concreto (pieza colgada, debilitamiento del rey, pérdida de material o táctica rival) y qué alternativa era mejor en lenguaje simple. Basa tus explicaciones estrictamente en los datos reales de Stockfish sin inventar jugadas.',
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
        return this.fallbackOutcome(request, 'api_error', startedAt);
      }

      const data = (await response.json()) as GeminiApiResponse;
      const analysis = parseGeminiAnalysis(data, request.criticalMoments);
      if (!analysis) {
        return this.fallbackOutcome(request, 'invalid_json', startedAt);
      }

      return {
        analysis,
        usedFallback: false,
        latencyMs: Date.now() - startedAt,
      };
    } catch {
      if (request.signal.aborted) {
        throw createAbortError();
      }
      return this.fallbackOutcome(
        request,
        timedOut ? 'timeout' : 'api_error',
        startedAt
      );
    } finally {
      clearTimeout(timeoutHandle);
      request.signal.removeEventListener('abort', onCallerAbort);
    }
  }

  private fallbackOutcome(
    request: GameAnalyzeRequest,
    reason: string,
    startedAt: number
  ): GameAnalyzeOutcome {
    const latencyMs = Date.now() - startedAt;
    logger.warning(
      'GAME_ANALYZE_FALLBACK',
      'Se aplicó diagnóstico técnico local de respaldo tras fallo de Gemini',
      {
        roomId: request.roomId,
        model: this.model,
        reason,
        latencyMs,
      }
    );

    return {
      analysis: buildLocalFallbackAnalysis(request),
      usedFallback: true,
      fallbackReason: reason,
      latencyMs,
    };
  }
}

function createAbortError(): Error {
  const err = new Error('ANALYSIS_ABORTED');
  err.name = 'AbortError';
  return err;
}
