# 03 — Protocolo WebSocket (Socket.io) y Endpoints HTTP

Contratos tipados definidos de forma simétrica en `server/src/types/socket.ts` y `client/src/types/socket.ts`.

---

## 1. Configuración de transporte

- **Servidor (`server/src/index.ts`):** `pingInterval: 25000` ms, `pingTimeout: 20000` ms. En desarrollo habilita CORS para `CLIENT_ORIGIN`; en producción opera same-origin.
- **Cliente (`client/src/services/socket.ts`):** `autoConnect: false`, `reconnection: true`, `reconnectionAttempts: 12`, `reconnectionDelay: 500` ms, `reconnectionDelayMax: 2500` ms, `transports: ['websocket', 'polling']`.

---

## 2. Eventos Cliente → Servidor (`ClientToServerEvents`)

| Evento | Payload entrada | Respuesta `ack` | Efectos y validaciones |
| :--- | :--- | :--- | :--- |
| `room:create` | `RoomCreatePayload` *(opcional)* | `RoomCreateResponse` | Verifica `MAX_ACTIVE_ROOMS`. Si el socket ya estaba en otra sala, la abandona primero (`previousDisconnect`). Acepta opcionalmente `{ opponentType?: 'human' \| 'ai', aiDifficulty?, gameMode?: 'normal' \| 'short_challenge', positionId?, initialFen? }`. En `short_challenge` valida `positionId` contra el catálogo curado y/o `initialFen` en `chess.js` (`INVALID_PAYLOAD` si es inválido, no es turno `'w'` o ya está terminada). Si `opponentType === 'ai'`, la sala nace en `status: 'playing'`. Crea la sala en RAM, inicia timer de inactividad (30 min), une al socket y devuelve `{ ok: true, roomId, role: 'host', color: 'w', reconnectToken, state }`. |
| `room:join` | `{ roomId: string }` | `RoomJoinResponse` | Valida formato (`/^[A-Za-z0-9_-]{6,32}$/`) y existencia (`ROOM_NOT_FOUND`). Rechaza al propio anfitrión o terceros (`ROOM_FULL`, incluso durante la gracia de 20 s del invitado). Re-join del mismo `guestSocketId` es idempotente. Si venía de otra sala, notifica al oponente previo. Asigna `guest` (`b`), genera `guestToken`, notifica `room:guest_joined` al anfitrión y devuelve estado + `inactivityWarning` si está activa. |
| `room:reconnect` | `{ roomId: string, token: string }` | `RoomReconnectResponse` | Valida `roomId` y formato de `token` (`/^[A-Za-z0-9_-]{16,64}$/`). Compara en tiempo constante con `hostToken` o `guestToken`. Cancela el timer de gracia (`hostDisconnectTimer` o `guestDisconnectTimer`), desconecta el socket previo si seguía abierto, reincorpora el nuevo socket a la sala, notifica `room:opponent_reconnected` al oponente y devuelve estado + `inactivityWarning`. |
| `room:leave` | `{ roomId: string }` | `RoomLeaveResponse` *(opcional)* | Exclusivo para el invitado (`FORBIDDEN` si no es `guestSocketId`). Libera inmediatamente el asiento (`guestSocketId = null`, `guestToken = null`), pasa `status` a `'waiting'` (si no estaba `'finished'`), ejecuta `socket.leave(roomId)` y emite `room:guest_left` al anfitrión manteniendo el `FEN`. |
| `room:invite_ai` | `{ roomId: string, difficulty: 'easy' \| 'medium' \| 'hard' }` | `RoomInviteAiResponse` | Exclusivo para el anfitrión (`FORBIDDEN` si no es `hostSocketId`). Valida payload (`INVALID_PAYLOAD`) y sala en estado `'waiting'` sin invitado ni gracia de invitado (`ROOM_NOT_WAITING`). Asigna `opponentType = 'ai'` y `aiDifficulty`, pasa `status` a `'playing'`, registra `AI_INVITED` y devuelve el estado actualizado para que el cliente ejecute Stockfish WASM en su Web Worker. |
| `game:move` | `{ roomId: string, from: string, to: string, promotion?: 'q' \| 'r' \| 'b' \| 'n' }` | `GameMoveResponse` | Validación defensiva previa en `registerHandlers.ts`: objeto no nulo, `from`/`to` en `/^[a-h][1-8]$/`, `promotion` opcional válida (`INVALID_PAYLOAD` si falla). Verifica pertenencia, partida activa, oponente disponible (humano conectado o IA), turno del color del socket y legalidad en `chess.js`. Registra la jugada en `room.moves`, incrementa `moveSeq`, reinicia timers 30+2 min, evalúa fin de partida y emite `game:state` (con `lastMove` y, si terminó, `moves`). |
| `game:ai_move` | `{ roomId: string, from: string, to: string, promotion?: 'q' \| 'r' \| 'b' \| 'n' }` | `GameMoveResponse` | Exclusivo para `hostSocketId` cuando `opponentType === 'ai'`, `status === 'playing'` y `turn === 'b'` (jugada calculada localmente por Stockfish WASM en el navegador del anfitrión). Valida payload y legalidad en `chess.js`, registra en `room.moves`, incrementa `moveSeq`, reinicia timers 30+2 min y emite `game:state` (con `lastMove` para disparar la animación de ~1 s). |
| `game:analyze` | `{ roomId: string, criticalMoments: CriticalMomentInput[] }` | `GameAnalyzeResponse` | Disponible para cualquier participante de la sala (`host` o `guest`) únicamente cuando `status === 'finished'` (`GAME_NOT_FINISHED` si no terminó). Valida payload defensivamente (máx. 6 momentos críticos con `pieceName`, `from`, `to`, `bestPieceName`, `bestFrom`, `bestTo`), reutiliza caché en RAM por color si ya se calculó, controla `MAX_CONCURRENT_ANALYSES` y concurrencia por sala (`ANALYSIS_IN_PROGRESS`), invoca `geminiAnalyzer.ts` con `AbortController` y devuelve `{ ok: true, analysis: { summary, weaknesses, keyMistakes }, usedFallback }` en español cotidiano. |
| `game:end` | `{ roomId: string }` | *(sin ack)* | Exclusivo para el anfitrión (`room.hostSocketId === socket.id`); ignorado si lo envía un invitado. Destruye la sala (`ENDED_BY_HOST`), limpia los 4 timers, emite `room:closed` a ambos participantes y expulsa los sockets de la sala (`socketsLeave`). |
| `disconnect` | *(nativo de Socket.io: `reason`)* | — | Si `reason === 'client namespace disconnect'`: salida inmediata (destruye sala si anfitrión; libera puesto si invitado). En cualquier otro corte de transporte (`transport close`, `ping timeout`, etc.): inicia ventana de gracia de 20 s y emite `room:opponent_reconnecting` al oponente. |

---

## 3. Eventos Servidor → Cliente (`ServerToClientEvents`)

| Evento | Payload | Comportamiento en el cliente (`useChessRoom.ts`) |
| :--- | :--- | :--- |
| `room:guest_joined` | `{ status: RoomStatus, notice: string }` | Actualiza `status` (normalmente a `'playing'`), limpia `isOpponentReconnecting`, cierra `InviteModal` y muestra `notice`. |
| `room:guest_left` | `{ status: RoomStatus, notice: string }` | Actualiza `status` (a `'waiting'` salvo `'finished'`), limpia `isOpponentReconnecting`, conserva el tablero (`FEN`), habilita botón «Enlace» al anfitrión y muestra `notice`. |
| `room:opponent_reconnecting` | `{ notice: string }` | Activa `isOpponentReconnecting = true` (pausa movimientos locales) y muestra aviso de reconexión en tono de advertencia. |
| `room:opponent_reconnected` | `{ notice: string }` | Limpia `isOpponentReconnecting = false` (reanuda movimientos) y muestra `notice`. |
| `game:state` | `GameStatePayload` | Actualiza `fen`, `turn`, `status`, `inCheck`, `opponentType`, `aiDifficulty`, `moveSeq`, `lastMove`, `moves` (solo al terminar), `result`, limpia cualquier alerta de inactividad activa (`inactivityClosesAt = null`) y dispara animación de ~1 s si `lastMove.color !== playerColor`. |
| `room:inactivity_warning` | `{ closesAt: number, remainingSeconds: number, notice: string }` | Inicia cuenta regresiva local segundo a segundo hacia `closesAt` y muestra banner de advertencia. |
| `room:closed` | `{ reason: RoomCloseReason, notice: string }` | Marca cierre intencional, desconecta el socket, limpia estado local, redirige a `/` (`replaceState`) y muestra `notice` en `HomeScreen`. |

---

## 4. Estructuras de datos principales

### `GameStatePayload` y tipos de análisis
```ts
export type AiDifficulty = 'easy' | 'medium' | 'hard';
export type OpponentType = 'human' | 'ai';
export type GameMode = 'normal' | 'short_challenge';
export type MistakeSeverity = 'inaccuracy' | 'mistake' | 'blunder';

export interface RoomCreatePayload {
  opponentType?: OpponentType;
  aiDifficulty?: AiDifficulty;
  gameMode?: GameMode;
  positionId?: string;
  initialFen?: string;
}

export interface LastMoveInfo {
  from: string;
  to: string;
  color: 'w' | 'b';
  piece: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
  promotion?: 'q' | 'r' | 'b' | 'n';
  captured?: boolean;
  castleRook?: { from: string; to: string };
}

export interface RecordedMove {
  ply: number;
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
}

export interface CriticalMomentInput {
  moveNumber: number;
  ply: number;
  color: 'w' | 'b';
  playedMove: string;
  pieceName: string;
  from: string;
  to: string;
  bestMove: string;
  bestPieceName: string;
  bestFrom: string;
  bestTo: string;
  cpLoss: number;
  severity: MistakeSeverity;
  evalBefore: string;
  evalAfter: string;
}

export interface GameAnalysisMistake {
  ply?: number;
  moveNumber: number;
  playedMove: string;
  pieceName: string;
  from: string;
  to: string;
  bestMove: string;
  bestPieceName: string;
  bestFrom: string;
  bestTo: string;
  severity: MistakeSeverity;
  risk: string;
  betterOption: string;
}

export interface GameAnalysisResult {
  summary: string;
  weaknesses: string[];
  keyMistakes: GameAnalysisMistake[];
}

export interface GameStatePayload {
  fen: string;
  turn: 'w' | 'b';
  status: 'waiting' | 'playing' | 'finished';
  inCheck: boolean;
  opponentType: OpponentType;
  aiDifficulty?: AiDifficulty;
  gameMode: GameMode;
  positionId?: string;
  positionTitle?: string;
  moveSeq: number;
  lastMove?: LastMoveInfo;
  moves?: RecordedMove[];
  result?: {
    reason: 'checkmate' | 'stalemate' | 'draw' | 'threefold' | 'insufficient_material';
    winner?: 'w' | 'b';
  };
  notice?: string;
}
```

### Respuestas `ack`
```ts
// room:create
{ ok: true; roomId: string; role: 'host'; color: 'w'; reconnectToken: string; state: GameStatePayload }
| { ok: false; code: RoomErrorCode; message: string }

// room:join
{ ok: true; roomId: string; role: 'guest'; color: 'b'; reconnectToken: string; state: GameStatePayload; inactivityWarning: InactivityWarningPayload | null }
| { ok: false; code: RoomErrorCode; message: string }

// room:reconnect
{ ok: true; roomId: string; role: 'host' | 'guest'; color: 'w' | 'b'; state: GameStatePayload; inactivityWarning: InactivityWarningPayload | null }
| { ok: false; code: RoomErrorCode; message: string }

// room:invite_ai
{ ok: true; state: GameStatePayload }
| { ok: false; code: RoomErrorCode; message: string }

// game:move / game:ai_move / room:leave
{ ok: true } | { ok: false; code: RoomErrorCode }

// game:analyze
{ ok: true; analysis: GameAnalysisResult; usedFallback: boolean }
| { ok: false; code: RoomErrorCode; message: string }
```

---

## 5. Códigos de error, motivos de cierre y resultados

### Códigos de error (`RoomErrorCode`)

| Código | Cuándo se devuelve |
| :--- | :--- |
| `ROOM_NOT_FOUND` | `roomId` con formato inválido o sala inexistente/cerrada. |
| `ROOM_FULL` | Ya existen 2 jugadores (o el invitado está en ventana de gracia de 20 s), o el anfitrión intenta hacer `room:join` a su propia sala. |
| `INVALID_ROOM` | Reservado para validación de sala inválida. |
| `INVALID_PAYLOAD` | Payload nulo, malformado, casilla fuera de `a1-h8`, promoción inválida en `game:move`, o configuración/`positionId`/`initialFen` inválido en `room:create`. |
| `INVALID_TOKEN` | Token de `room:reconnect` con formato inválido o que no coincide con `hostToken` ni `guestToken`. |
| `SERVER_BUSY` | Se alcanzó `MAX_ACTIVE_ROOMS` en `room:create`. |
| `NOT_IN_ROOM` | El socket intenta mover en una sala a la que no pertenece. |
| `FORBIDDEN` | Un socket no-invitado intenta ejecutar `room:leave`. |
| `WAITING_FOR_OPPONENT` | Se intenta mover mientras falta el invitado o alguno de los dos jugadores está reconectando. |
| `NOT_YOUR_TURN` | El jugador intenta mover fuera de su turno. |
| `GAME_FINISHED` | Se intenta mover en una partida con `status === 'finished'`. |
| `ILLEGAL_MOVE` | Movimiento rechazado por `chess.js`. |
| `AI_UNAVAILABLE` | En `game:analyze`, cuando se alcanzó `MAX_CONCURRENT_ANALYSES` o no es posible ejecutar análisis. |
| `ROOM_NOT_WAITING` | Se intenta invitar IA en una sala que ya tiene oponente o finalizó. |
| `GAME_NOT_FINISHED` | Se invoca `game:analyze` antes de que la partida esté en `status === 'finished'`. |
| `ANALYSIS_IN_PROGRESS` | Ya existe una solicitud de análisis en vuelo para esa sala. |

### Motivos de cierre (`RoomCloseReason`)

| Código | Origen |
| :--- | :--- |
| `HOST_DISCONNECTED` | El anfitrión cerró la pestaña (`beacon-exit`), desconectó explícitamente o agotó los 20 s de gracia. |
| `ENDED_BY_HOST` | El anfitrión confirmó el botón **«Terminar juego»** (`game:end`). |
| `INACTIVITY_TIMEOUT` | Expiraron los 30 + 2 minutos sin jugadas válidas. |
| `SERVER_SHUTDOWN` | El servidor recibió `SIGTERM` / `SIGINT` y cerró ordenadamente. |

### Resultados de partida (`GameResultReason`)
- `checkmate` (incluye `winner: 'w' | 'b'`)
- `stalemate`
- `threefold`
- `insufficient_material`
- `draw`

---

## 6. Endpoints HTTP auxiliares (`server/src/index.ts`)

| Método y ruta | Body / Respuesta | Propósito |
| :--- | :--- | :--- |
| `GET /health` | `200 OK` `{ "status": "ok", "activeRooms": number }` | Healthcheck para Cloud Run y monitoreo (`Cache-Control: no-cache, no-store, must-revalidate`). `activeRooms` suma salas activas de Ajedrez + Duelo Sudoku. |
| `POST /api/rooms/beacon-exit` | Body JSON o `text/plain` (máx. `1kb`): `{ "roomId": string, "token": string }` → `204 No Content` | Receptor de `navigator.sendBeacon()` al dispararse `pagehide` (`!event.persisted`) tanto para salas de Ajedrez como de Duelo Sudoku. Destruye la sala al instante si `token` corresponde al anfitrión o libera el asiento al instante si corresponde al invitado. |

---

## 7. Eventos Socket.io del Módulo Sudoku (Duelo 1 vs 1)

Contratos tipados definidos simétricamente en `server/src/types/socket.ts` y `client/src/types/socket.ts`.

### Eventos Cliente → Servidor (Sudoku)

| Evento | Payload entrada | Respuesta `ack` | Efectos y validaciones |
| :--- | :--- | :--- | :--- |
| `sudoku:create` | `{ difficulty: 'easy' \| 'medium' \| 'hard' }` | `SudokuCreateResponse` | Valida dificultad (`INVALID_PAYLOAD`) y tope global `MAX_ACTIVE_ROOMS` (`SERVER_BUSY`). Abandona sala previa si el socket estaba en otra. Crea sala Sudoku en `status: 'waiting'` (tablero `null` hasta que llegue el invitado), inicia timer `30+2 min` y devuelve `{ ok: true, roomId, role: 'host', reconnectToken, state }`. |
| `sudoku:join` | `{ roomId: string }` | `SudokuJoinResponse` | Valida formato y existencia (`ROOM_NOT_FOUND`), rechaza al anfitrión o terceros (`ROOM_FULL`, incluso durante los 20 s de gracia). Al unirse el invitado, genera un tablero único de `room.difficulty`, pasa a `status: 'playing'`, reinicia el progreso inicial al conteo de pistas del tablero (`pistasIniciales/81`), devuelve `state` + `inactivityWarning` en `ack` y emite `sudoku:start` simultáneamente a ambos jugadores. |
| `sudoku:reconnect` | `{ roomId: string, token: string }` | `SudokuReconnectResponse` | Valida `roomId` y `token` con `crypto.timingSafeEqual` (`INVALID_TOKEN`). Cancela el timer de gracia de 20 s, reemplaza socket antiguo si seguía abierto, reincorpora a la sala, emite `sudoku:opponent_reconnected` al rival y devuelve estado + `inactivityWarning`. |
| `sudoku:progress` | `{ roomId: string, filledCount: number }` | *(sin ack)* | Valida pertenencia y `status === 'playing'`. Acota `filledCount` a entero en `[0, 81]` (celdas llenas totales sobre 81), reinicia timer `30+2 min` y emite `sudoku:opponent_progress` (`{ filledCount }`) únicamente al rival sin exponer dígitos del tablero. |
| `sudoku:submit` | `{ roomId: string, grid: number[] }` | `SudokuSubmitResponse` | Valida arreglo de 81 enteros `1–9`, inmutabilidad de pistas fijas y validez Sudoku en servidor. Si es correcta y la sala sigue en `playing`: declara ganador (`host` o `guest`), pasa a `status: 'finished'`, actualiza progreso a `81/81` y emite `sudoku:finished` a ambos. Si tiene errores: responde `{ ok: true, valid: false, message }` solo al remitente sin revelar celdas erróneas. |
| `sudoku:rematch_request` | `{ roomId: string }` | `SudokuRematchResponse` | Solo en `status === 'finished'` con ambos jugadores conectados (`WAITING_FOR_OPPONENT` si falta rival). Si solo uno lo solicitó, marca su flag y emite `sudoku:rematch_offered` al rival (`status: 'waiting_rival'`). Cuando ambos aceptan, genera un nuevo tablero con la misma dificultad, reinicia progreso (`pistasIniciales/81`) y revancha, pasa a `status: 'playing'`, reinicia timer `30+2 min` y emite `sudoku:start` a ambos (`status: 'restarted'`). |
| `sudoku:leave` | `{ roomId: string }` | `RoomLeaveResponse` *(opcional)* | Exclusivo del invitado (`FORBIDDEN` si no es invitado). Libera el asiento, cancela revancha pendiente, sale de la sala y emite `sudoku:opponent_left` al anfitrión. |
| `sudoku:end` | `{ roomId: string }` | *(sin ack)* | Exclusivo del anfitrión. Destruye la sala (`ENDED_BY_HOST`), limpia los 4 timers, emite `sudoku:closed` a ambos y expulsa los sockets. |

### Eventos Servidor → Cliente (Sudoku)

| Evento | Payload | Comportamiento en el cliente (`useSudokuRoom.ts`) |
| :--- | :--- | :--- |
| `sudoku:start` | `{ puzzle: number[], difficulty: SudokuDifficulty, round: number, initialFilledCount: number, status: 'playing', notice: string }` | Cierra `InviteModal`, carga el tablero inicial, limpia notas locales, reinicia progreso propio y rival a `initialFilledCount/81`, limpia estado de revancha y muestra `notice`. |
| `sudoku:opponent_progress` | `{ filledCount: number }` | Actualiza el indicador discreto `Rival: X/81`. |
| `sudoku:finished` | `{ winner: PlayerRole, reason: 'solved', notice: string }` | Bloquea el tablero, marca resultado y habilita botones **«Revancha»** y **«Salir»**. |
| `sudoku:rematch_offered` | `{ notice: string }` | Marca `rivalRequestedRematch = true` y muestra aviso discreto *«Tu rival pide revancha»*. |
| `sudoku:opponent_reconnecting` | `{ notice: string }` | Activa indicador de reconexión del rival durante ventana de gracia de 20 s. |
| `sudoku:opponent_reconnected` | `{ notice: string }` | Limpia indicador de reconexión del rival y muestra `notice`. |
| `sudoku:opponent_left` | `{ status: RoomStatus, notice: string }` | Limpia estado de revancha, actualiza estado y muestra `notice`. |
| `sudoku:inactivity_warning` | `InactivityWarningPayload` | Inicia cuenta regresiva de 2 min en el banner del sistema. |
| `sudoku:closed` | `RoomClosedPayload` | Desconecta socket, limpia estado local, redirige a `/` y muestra `notice`. |

### Estructuras de datos de Sudoku
```ts
export type SudokuDifficulty = 'easy' | 'medium' | 'hard';

export interface SudokuStatePayload {
  difficulty: SudokuDifficulty;
  status: RoomStatus;
  round: number;
  puzzle: number[] | null;
  myFilledCount: number;
  opponentFilledCount: number;
  winner?: PlayerRole;
  rematchRequestedByMe: boolean;
  rematchRequestedByOpponent: boolean;
  notice?: string;
}
```
