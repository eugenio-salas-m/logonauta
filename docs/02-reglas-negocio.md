# 02 — Reglas de Negocio y Ciclo de Vida

Este documento especifica el comportamiento funcional exacto implementado en `server/src/rooms/roomManager.ts`, `server/src/socket/registerHandlers.ts` y `client/src/`.

---

## 1. Principios estrictos del MVP («Ajedrez sin distracciones»)

1. **Sin persistencia ni cuentas:** No hay base de datos, registro, login ni almacenamiento de partidas pasadas. Todo existe únicamente en RAM mientras dura la sala.
2. **Sin ayudas visuales ni ruido:**
   - No existe historial de jugadas ni reloj de ajedrez.
   - **Cero sugerencias de jugadas:** `ChessBoard.tsx` nunca muestra puntos de casillas legales, flechas ni historial del último movimiento. Solo marca con un borde sutil la casilla de la pieza propia actualmente seleccionada.
   - **Sin chat:** La única comunicación escrita visible en pantalla son los avisos del sistema (`SystemNotice.tsx`).
3. **Entrada mínima e identidad visual:** La pantalla inicial (`/`) conserva un diseño estrictamente minimalista mostrando únicamente el botón principal con el ícono de Caballo blanco (`ChessPieceSvg` `type="n"`, texto oculto `sr-only` y `aria-label="Jugar"`) y, si corresponde, el aviso del sistema (`SystemNotice`) tras una redirección o cierre previo. En `GameScreen.tsx`, `AppLogo` se muestra de forma discreta (`24×24`) junto al indicador de rol en el encabezado.
4. **Enlaces a salas cerradas o inválidas:** Si un usuario abre `/sala/:roomId` de una partida inexistente, ya cerrada o llena, el cliente limpia la URL con `window.history.replaceState({}, '', '/')`, regresa a `/` y muestra el aviso del sistema correspondiente.

---

## 2. Estructura de sala en RAM y límites

Cada sala vive en `RoomManager` dentro de `rooms: Map<string, Room>` con índice inverso `socketToRoom: Map<string, string>` (O(1) para limpieza en desconexiones):

- **`id`:** 6 bytes aleatorios en `base64url` (validados por `/^[A-Za-z0-9_-]{6,32}$/`).
- **`hostSocketId` / `guestSocketId`:** IDs de socket actuales (o `null` si el puesto está libre o en ventana de gracia).
- **`hostToken` / `guestToken`:** Tokens efímeros de 16 bytes `base64url` (`/^[A-Za-z0-9_-]{16,64}$/`), verificados con `crypto.timingSafeEqual` para autorizar reconexión (`room:reconnect`) y cierre por beacon (`POST /api/rooms/beacon-exit`).
- **`chess`:** Instancia de `Chess` (`chess.js`) como única fuente de verdad del tablero.
- **`opponentType` / `aiDifficulty`:** `'human'` (por defecto) o `'ai'` con dificultad `'easy' | 'medium' | 'hard'`.
- **`aiThinking` / `aiAbortController`:** Estado de turno IA en vuelo y su `AbortController` para cancelación inmediata al destruir la sala o apagar el servidor.
- **`status`:** `'waiting' | 'playing' | 'finished'`.
- **`result`:** Presente solo cuando `status === 'finished'` (`checkmate`, `stalemate`, `threefold`, `insufficient_material`, `draw`).
- **Temporizadores por sala (4 referencias):** `warningTimer`, `closeTimer`, `hostDisconnectTimer`, `guestDisconnectTimer`.
- **Límites de capacidad global:** Si `rooms.size >= MAX_ACTIVE_ROOMS` (por defecto `500`) y el socket no reemplaza una sala propia, `createRoom()` rechaza con `SERVER_BUSY` y registra `WARNING` (`MAX_ROOMS_REACHED`). Para salas con IA rige además `MAX_ACTIVE_AI_ROOMS` (por defecto `50`), devolviendo `AI_UNAVAILABLE` al alcanzarse.

---

## 3. Roles y permisos

| Aspecto | Anfitrión (`host`) | Invitado (`guest`) | Tercero |
| :--- | :--- | :--- | :--- |
| **Color y orientación** | Blancas (`w`), abajo | Negras (`b`), tablero invertido | Rechazado (`ROOM_FULL`) |
| **Ingreso** | Botón «Jugar» (`room:create`) | Enlace `/sala/:roomId` (`room:join`) | Redirigido a `/` con aviso |
| **Modal de invitación / IA** | Se abre al crear; se cierra automáticamente al unirse un invitado o confirmar IA; mientras `status === 'waiting'` muestra los botones **«Enlace»** e **«Invitar IA»** (despliega 3 radio buttons: *Fácil*, *Medio*, *Difícil*). | No aplica | No aplica |
| **Botón de salida / cierre** | **«Terminar juego»** → confirmación en 2 pasos (4 s: *«¿Confirmar cierre?»*) → emite `game:end` y **destruye la sala** para ambos. | **«Salir de la partida»** → confirmación en 2 pasos (4 s: *«¿Confirmar salida?»*) → emite `room:leave` y **solo libera su puesto** manteniendo el tablero. | No aplica |
| **Permiso sobre `game:end`** | Permitido (`ENDED_BY_HOST`) | Bloqueado en servidor | Bloqueado en servidor |

### Reglas adicionales de pertenencia
- **Máximo 2 jugadores estricto:** `joinRoom()` rechaza con `ROOM_FULL` si `room.opponentType === 'ai' || room.guestSocketId !== null || room.guestDisconnectTimer !== null` (el puesto permanece reservado tanto para la IA como durante la ventana de gracia del invitado).
- **Idempotencia:** Si el mismo `guestSocketId` vuelve a emitir `room:join` sobre la misma sala, recibe su estado actual sin duplicar eventos `room:guest_joined` ni logs `GUEST_JOINED`.
- **Cambio de sala de un mismo socket:** Si un socket que ya participa en una sala A ejecuta `room:create` o `room:join` hacia una sala B, el servidor primero desconecta de forma inmediata su participación en A (`previousDisconnect`), ejecuta `socket.leave(roomA)` y notifica al oponente de A (`room:closed` o `room:guest_left`).

---

## 4. Reglas de movimiento, interacción táctil y agente IA

1. **Requisitos para mover (`game:move`):**
   - Payload válido (`roomId` string, `from` y `to` con formato `/^[a-h][1-8]$/`, `promotion` opcional en `q | r | b | n`).
   - El socket pertenece a la sala (`NOT_IN_ROOM`).
   - La partida no está terminada (`GAME_FINISHED`).
   - El oponente está listo (`hostSocketId` conectado y `opponentType === 'ai'` o `guestSocketId` conectado; de lo contrario `WAITING_FOR_OPPONENT`).
   - Es el turno del color del jugador (`NOT_YOUR_TURN`).
   - El movimiento es legal en `chess.js` (`ILLEGAL_MOVE` se ignora en silencio en el cliente sin mostrar sugerencias).
2. **Drag & Drop táctil y toque-a-toque (`ChessBoard.tsx`):**
   - Usa **Pointer Events** (`onPointerDown`, `onPointerMove`, `onPointerUp`, `onPointerCancel`) con `setPointerCapture` y `touch-action: none` (`touch-none`), reemplazando el Drag & Drop HTML5 para compatibilidad total con teléfonos y tablets.
   - Si el desplazamiento es menor al umbral (`6 px`), el gesto se resuelve como **toque-a-toque** (seleccionar pieza propia → tocar casilla destino).
   - Al superar el umbral, entra en modo arrastre mostrando una **pieza fantasma flotante** (`position: fixed`, `pointer-events: none`) desplazada ligeramente por encima del dedo cuando `pointerType === 'touch'` para no ocultar la casilla destino (centrada bajo el puntero con mouse).
   - La casilla destino se calcula geométricamente con `getBoundingClientRect()` respetando la orientación del tablero (`w`/`b`). Nunca se muestran sugerencias ni resaltados de jugadas legales.
3. **Coronación de peón:** El cliente abre `PromotionModal` (`q`, `r`, `b`, `n`) únicamente cuando detecta un intento geométrico de peón avanzando a su fila de coronación (`7→8` blancas, `2→1` negras con `|Δcolumna| ≤ 1`), sin consultar ni exponer legalidad.
4. **Agente IA (Gemini API en backend):**
   - El anfitrión puede invitar a la IA (`room:invite_ai`) únicamente cuando `status === 'waiting'`, eligiendo `easy` (*Fácil*), `medium` (*Medio*) o `hard` (*Difícil*). Si un invitado humano salió antes, el anfitrión puede continuar la posición actual contra la IA.
   - La IA juega siempre con **Negras (`b`)**. Si la posición ya tenía turno de negras al invitarla, ejecuta su movimiento de inmediato; en caso contrario, responde tras cada movimiento válido de blancas.
   - **Perfiles de dificultad y filtro previo ligero (`chess.js`):**
     - **Fácil (`easy`):** Temperatura moderada (`0.55`) y `thinkingBudget: 128` (en Gemini 2.5) con prompt de principiante coherente (desarrollo simple y capturas obvias, evitando colgar la dama o torres gratis en 1 jugada salvo imprecisiones menores).
     - **Medio (`medium`) y Difícil (`hard`):** Antes de consultar a Gemini, un filtro táctico ligero con `chess.js` evalúa las jugadas legales en 1 jugada: si existe **mate en 1 inmediato** (o única jugada legal), se ejecuta directamente; en caso contrario, filtra jugadas que permitan mate en 1 rival o blunders evidentes de material (`Δ ≤ -3` cuando existen alternativas seguras) y ordena las jugadas candidatas prioritarias antes de enviarlas en el prompt.
     - **Difícil (`hard`):** Temperatura baja (`0.05`), `thinkingBudget: 2048` (en Gemini 2.5) y *system prompt* con lista de verificación obligatoria: mates en 1 propios/rivales, piezas colgadas propias/rivales, control del centro y desarrollo/seguridad del rey.
   - El backend construye un prompt con el `FEN`, la dificultad y la lista explícita de jugadas candidatas legales en formato UCI (`chess.moves({ verbose: true })`), exigiendo respuesta JSON estructurada (`{ "move": "<uci>" }`) mediante `responseSchema`.
   - Antes de aplicar la jugada, el servidor verifica que la sala no haya sido destruida ni abortada, que el `FEN` y el turno sigan vigentes y que el movimiento sea válido en `chess.js`.
   - **Fallback garantizado:** Ante timeout (`GEMINI_TIMEOUT_MS`), error de API, JSON inválido o jugada ilegal (con hasta 1 reintento rápido solo ante jugada ilegal si queda tiempo), el servidor elige una jugada legal de respaldo reutilizando la evaluación táctica local (evitando blunders graves incluso en `easy`) y registra `WARNING` (`AI_MOVE_FALLBACK`), evitando bloquear la partida.
   - **Cancelación limpia:** Todo cierre o destrucción de sala ejecuta `aiAbortController.abort()` dentro de `clearTimers(room)` y `destroyAllRooms()`.
5. **Fin de partida:** Al producirse jaque mate, ahogado, triple repetición, material insuficiente o tablas por regla de 50 jugadas, `status` pasa a `'finished'`, se bloquean jugadas adicionales y se difunde el aviso del sistema. La posición final permanece visible hasta que el anfitrión pulse «Terminar juego», cierre la pestaña o venza el temporizador de inactividad.

---

## 5. Ciclo de vida ante desconexiones, ventana de gracia (20 s) y `beacon-exit`

```mermaid
stateDiagram-v2
    [*] --> waiting: room:create (Anfitrión)
    waiting --> playing: room:join (Invitado)
    playing --> waiting: Invitado sale (room:leave / beacon-exit / vence gracia 20s)
    playing --> finished: Jaque mate / Tablas
    waiting --> closed: Anfitrión termina / beacon-exit / vence gracia 20s / inactividad 30+2m
    playing --> closed: Anfitrión termina / beacon-exit / vence gracia 20s / inactividad 30+2m
    finished --> closed: Anfitrión termina / beacon-exit / vence gracia 20s / inactividad 30+2m
    closed --> [*]
```

### A. Corte de transporte (ventana de gracia de 20 segundos)
Pensada para sobrevivir cambios de app en móvil (p. ej. compartir el enlace por WhatsApp), saltos Wi-Fi ↔ 4G/5G y el corte máximo de 60 minutos de Cloud Run:

- Cuando Socket.io dispara `disconnect` con un motivo distinto de `'client namespace disconnect'` (por ejemplo `'transport close'`, `'ping timeout'`, `'transport error'`):
  - **Si era el anfitrión:** `hostSocketId = null`, arranca `hostDisconnectTimer` (`RECONNECT_GRACE_MS = 20000` ms), se pausan las jugadas y el invitado recibe `room:opponent_reconnecting`. Si no reconecta en 20 s, la sala se destruye (`HOST_DISCONNECTED`) y el invitado recibe `room:closed`.
  - **Si era el invitado:** `guestSocketId = null` (conservando `guestToken`), arranca `guestDisconnectTimer` (`20000` ms), se pausan las jugadas y el anfitrión recibe `room:opponent_reconnecting`. Durante esos 20 s ningún tercero puede tomar su lugar (`ROOM_FULL`). Si no reconecta en 20 s, se limpia `guestToken`, `status` vuelve a `'waiting'` (salvo `'finished'`) y el anfitrión recibe `room:guest_left`.
- **Reconexión automática del cliente:** El cliente tiene `reconnection: true` (hasta 12 intentos, backoff 500–2500 ms) y fuerza `socket.connect()` al volver a primer plano (`visibilitychange`). Al reconectar el transporte, emite `room:reconnect` con `{ roomId, token }`; el servidor cancela el timer de gracia, reemplaza el socket antiguo si seguía abierto, reincorpora al socket a la sala y avisa al oponente con `room:opponent_reconnected`.

### B. Cierre explícito de pestaña (`POST /api/rooms/beacon-exit`)
- Ante el evento `pagehide` del navegador (cuando `!event.persisted`, es decir, cierre real de pestaña o recarga), `useChessRoom.ts` envía `navigator.sendBeacon('/api/rooms/beacon-exit', { roomId, token })`.
- El servidor valida `{ roomId, token }` con comparación en tiempo constante:
  - Si coincide con `hostToken`: destruye la sala **de inmediato** (`HOST_DISCONNECTED`) sin esperar los 20 s y emite `room:closed` al invitado.
  - Si coincide con `guestToken`: libera el asiento del invitado **de inmediato** (`GUEST_CLOSED_TAB`) sin esperar los 20 s y emite `room:guest_left` al anfitrión manteniendo el tablero intacto.
- También se ejecuta desconexión inmediata (sin gracia) si el cliente cierra el socket explícitamente (`reason === 'client namespace disconnect'`, p. ej. navegación hacia atrás por `popstate`).

---

## 6. Temporizador de inactividad (30 + 2 minutos)

1. **Inicio y reinicio:** `scheduleInactivityWarning(room)` se inicia al crear la sala y se reinicia **únicamente** al ejecutarse un movimiento válido en `makeMove()`. La entrada, salida o reconexión del invitado no reinicia ni duplica estos temporizadores.
2. **Fase 1 (30 minutos sin movimientos — `INACTIVITY_WARNING_MS`):**
   - `warningTimer` se limpia (`warningTimer = null`), se calcula `closesAt = Date.now() + inactivityCloseGraceMs`, se registra `WARNING` (`INACTIVITY_WARNING`), se emite `room:inactivity_warning` a la sala y se inicia `closeTimer`.
   - El cliente muestra una cuenta regresiva en vivo en el banner de aviso del sistema. Si un nuevo invitado se une durante esta ventana, `room:join` incluye `inactivityWarning` con los segundos restantes actuales.
3. **Cancelación por actividad:** Cualquier jugada válida durante los 2 minutos limpia `warningTimer`, `closeTimer` e `inactivityClosesAt`, reinicia el ciclo de 30 minutos y limpia la alerta en los clientes al difundirse `game:state`.
4. **Fase 2 (2 minutos después sin movimientos — `INACTIVITY_CLOSE_GRACE_MS`):**
   - `closeTimer` se limpia (`closeTimer = null`), destruye la sala (`INACTIVITY_TIMEOUT`), libera memoria y emite `room:closed` a todos los participantes.
5. **Garantía contra fugas de memoria:** `clearTimers(room)` limpia de forma obligatoria los 4 temporizadores (`warningTimer`, `closeTimer`, `hostDisconnectTimer`, `guestDisconnectTimer`) y aborta cualquier llamada IA pendiente (`aiAbortController?.abort()`) en todos los caminos de cierre (`destroyRoom` y `destroyAllRooms`).
