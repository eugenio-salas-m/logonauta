# 02 — Reglas de Negocio y Ciclo de Vida

Este documento especifica el comportamiento funcional exacto implementado en `server/src/rooms/roomManager.ts`, `server/src/socket/registerHandlers.ts` y `client/src/`.

---

## 1. Principios estrictos del MVP («Ajedrez sin distracciones»)

1. **Sin persistencia ni cuentas:** No hay base de datos, registro, login ni almacenamiento de partidas pasadas. Todo existe únicamente en RAM mientras dura la sala.
2. **Sin ayudas visuales ni ruido:**
   - No existe historial de jugadas visible durante la partida ni reloj de ajedrez. *(El servidor registra un arreglo efímero `moves` en RAM únicamente para alimentar «Analizar partida» cuando `status === 'finished'`, y lo destruye al cerrarse la sala.)*
   - **Cero sugerencias de jugadas:** `ChessBoard.tsx` nunca muestra puntos de casillas legales, flechas ni resaltado persistente del último movimiento. Solo marca con un borde sutil la casilla de la pieza propia actualmente seleccionada y reproduce una animación transitoria de ~1 s en jugadas del oponente que limpia todo resaltado al terminar.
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
- **`moves` y `moveSeq`:** Arreglo efímero de jugadas registradas en RAM (`ply`, `color`, `san`, `uci`, `fenBefore`, `fenAfter`) y contador monotónico `moveSeq` + `lastMove` (con `castleRook` para animación). `moves` solo se expone al cliente cuando `status === 'finished'` y se borra al destruirse la sala.
- **`opponentType` / `aiDifficulty`:** `'human'` (por defecto) o `'ai'` con dificultad `'easy' | 'medium' | 'hard'` (ejecutado localmente en el cliente con Stockfish WASM).
- **`analysisAbortController` / `cachedAnalysis`:** Controlador `AbortController` para cancelar llamadas de `game:analyze` a Gemini al destruir la sala o apagar el servidor, y caché efímero en RAM por color para evitar doble consumo si el jugador reabre el modal.
- **`status`:** `'waiting' | 'playing' | 'finished'`.
- **`result`:** Presente solo cuando `status === 'finished'` (`checkmate`, `stalemate`, `threefold`, `insufficient_material`, `draw`).
- **Temporizadores por sala (4 referencias):** `warningTimer`, `closeTimer`, `hostDisconnectTimer`, `guestDisconnectTimer`.
- **Límites de capacidad global:** Si `rooms.size >= MAX_ACTIVE_ROOMS` (por defecto `500`) y el socket no reemplaza una sala propia, `createRoom()` rechaza con `SERVER_BUSY` y registra `WARNING` (`MAX_ROOMS_REACHED`). Para análisis post-partida con Gemini rige `MAX_CONCURRENT_ANALYSES` (por defecto `10`).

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
3. **Animación de ~1 segundo para la jugada del oponente y repetición post-partida (`ChessBoard.tsx`):**
   - En partida activa (`interactive={true}`, valor por defecto), se reproduce **únicamente** cuando mueve el oponente (humano o Stockfish), detectado mediante `moveSeq` incremental y `lastMove.color !== playerColor`. Nunca se anima la jugada propia ni la carga inicial/reconexión.
   - En modo solo lectura (`interactive={false}`, usado en el análisis post-partida), `ChessBoard.tsx` deshabilita Pointer Events y selección, y permite reproducir bajo demanda (`replay`) cualquier jugada desde `fenBefore` hacia `fenAfter` conservando la orientación del jugador.
   - Secuencia de ~1000 ms:
     1. **~250 ms:** Resaltado breve de la casilla origen y la pieza a mover sobre la posición previa.
     2. **~500 ms:** Desplazamiento fluido mediante una capa SVG flotante (`pointer-events: none`, `transform: translate3d(...)`) hacia la casilla destino. Soporta **enroque** (rey y torre animados en paralelo con `castleRook`), **coronación** (desplaza peón y asienta la pieza coronada) y **orientación invertida (`w`/`b`)**.
     3. **~250 ms:** Asentamiento en el nuevo `FEN` y limpieza total de cualquier resaltado para mantener el tablero minimalista.
4. **Coronación de peón:** El cliente abre `PromotionModal` (`q`, `r`, `b`, `n`) únicamente cuando detecta un intento geométrico de peón avanzando a su fila de coronación (`7→8` blancas, `2→1` negras con `|Δcolumna| ≤ 1`), sin consultar ni exponer legalidad.
5. **Agente IA local con Stockfish WASM en Web Worker:**
   - El anfitrión puede invitar a la IA (`room:invite_ai`) únicamente cuando `status === 'waiting'`, eligiendo `easy` (*Fácil*), `medium` (*Medio*) o `hard` (*Difícil*). Si un invitado humano salió antes, el anfitrión puede continuar la posición actual contra Stockfish.
   - Calibración UCI en el Web Worker single-threaded lite del cliente:
     - **Fácil (`easy`):** `Skill Level = 2`, `depth = 5`, `movetime = 250 ms`.
     - **Medio (`medium`):** `Skill Level = 10`, `depth = 10`, `movetime = 600 ms`.
     - **Difícil (`hard`):** `Skill Level = 20`, `depth = 15`, `movetime = 1200 ms`.
   - Stockfish juega con **Negras (`b`)** en el navegador del anfitrión y envía la jugada calculada al servidor mediante `game:ai_move`; el servidor valida legalidad en `chess.js`, registra la jugada en `room.moves`, reinicia el timer 30 + 2 min y difunde `game:state` (disparando la animación de ~1 s). Si el anfitrión reconecta dentro de los 20 s de gracia y es turno de negras, el cliente retoma automáticamente el cálculo de Stockfish.
6. **Fin de partida y análisis post-partida (`Stockfish` + `Gemini API`):**
   - Al producirse jaque mate, ahogado, triple repetición, material insuficiente o tablas por regla de 50 jugadas, `status` pasa a `'finished'`, se bloquean jugadas adicionales, se difunde el aviso del sistema y se adjunta `moves` efímero para habilitar análisis.
   - En `status === 'finished'` aparece el botón **«Analizar partida»** junto a **«Terminar juego»** (anfitrión) o **«Salir de la partida»** (invitado humano), disponible para ambos jugadores en partidas humano vs. humano y para el anfitrión en partidas contra Stockfish, evaluando y reportando **exclusivamente las jugadas propias de su color** (Blancas `'w'` para el anfitrión, Negras `'b'` para el invitado).
   - **Etapa 1 (Cliente — Stockfish):** El Web Worker evalúa únicamente las posiciones necesarias para las jugadas de `playerColor` (`depth = 10`, `movetime = 180 ms` por posición, con indicador de progreso y cancelación) y extrae hasta **5 momentos críticos propios** (`move.color === playerColor`, nunca jugadas del oponente) por caída de centipeones (`inaccuracy`: `50–119 cp`, `mistake`: `120–249 cp`, `blunder`: `≥ 250 cp` o mate perdido/concedido) junto con la mejor jugada alternativa.
   - **Etapa 2 (Backend — `game:analyze` + `geminiAnalyzer.ts`):** El cliente envía esos momentos críticos al servidor; el backend determina el `playerColor` del solicitante a partir de su socket (`hostSocketId → 'w'`, `guestSocketId → 'b'`), filtra defensivamente `criticalMoments` para garantizar `color === playerColor` (tanto en `registerHandlers.ts`, `roomManager.ts` como `geminiAnalyzer.ts`), adjunta resultado/secuencia efímera desde RAM e invoca Gemini API (`responseSchema` JSON) exigiendo explícitamente que `summary`, `weaknesses[]` y `keyMistakes[]` se refieran únicamente a ese jugador. La caché en RAM (`cachedAnalysis`) y los `AbortController` (`analysisAbortControllers`) se mantienen separados por color (`'w'` y `'b'`), con fallback técnico local en español si Gemini falla o no está configurado.
   - **Repetición interactiva de errores clave (`AnalysisModal.tsx`):** Cada tarjeta de `keyMistakes[]` es clicable con comportamiento **acordeón** (solo una tarjeta expandida a la vez, con estado seleccionado e ícono discreto de reproducción). Al pulsar una tarjeta se despliega de forma inline inmediatamente debajo de esa misma tarjeta una vista previa de solo lectura (`ChessBoard` con `interactive={false}`) reconstruida localmente desde `moves: RecordedMove[]` (`fenBefore` → `fenAfter`) respetando la orientación del jugador, reproduciendo automáticamente la animación de ~1 s y ajustando suavemente el scroll (`scrollIntoView({ behavior: 'smooth', block: 'nearest' })`) si queda parcialmente fuera de vista. Incluye botón **«Repetir»** y toggle **«Ver mejor opción»** / **«Ver jugada hecha»** para animar desde el mismo `fenBefore` la jugada recomendada por Stockfish (`bestFrom → bestTo`, incluyendo enroque y coronación). Volver a pulsar la tarjeta abierta o cerrar el modal colapsa la vista y limpia por completo el estado local de vista previa.
   - **Cancelación limpia:** Todo cierre o destrucción de sala aborta todos los análisis activos (`analysisAbortControllers`) dentro de `clearTimers(room)` y `destroyAllRooms()`.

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
5. **Garantía contra fugas de memoria:** `clearTimers(room)` limpia de forma obligatoria los 4 temporizadores (`warningTimer`, `closeTimer`, `hostDisconnectTimer`, `guestDisconnectTimer`) y aborta todos los análisis Gemini pendientes (`analysisAbortControllers`) en todos los caminos de cierre (`destroyRoom` y `destroyAllRooms`).
