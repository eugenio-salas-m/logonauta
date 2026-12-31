# 02 — Reglas de Negocio y Ciclo de Vida

Este documento especifica el comportamiento funcional exacto implementado en `server/src/rooms/roomManager.ts`, `server/src/socket/registerHandlers.ts` y `client/src/`.

---

## 1. Principios estrictos del MVP («Ajedrez sin distracciones»)

1. **Sin persistencia ni cuentas:** No hay base de datos, registro, login ni almacenamiento de partidas pasadas. Todo existe únicamente en RAM mientras dura la sala.
2. **Sin ayudas visuales ni ruido:**
   - No existe historial de jugadas visible durante la partida ni reloj de ajedrez. *(El servidor registra un arreglo efímero `moves` en RAM únicamente para alimentar «Analizar partida» cuando `status === 'finished'`, y lo destruye al cerrarse la sala.)*
   - **Cero sugerencias de jugadas:** `ChessBoard.tsx` nunca muestra puntos de casillas legales, flechas ni resaltado persistente del último movimiento. Solo marca con un borde sutil la casilla de la pieza propia actualmente seleccionada y reproduce una animación transitoria de ~1 s en jugadas del oponente que limpia todo resaltado al terminar.
   - **Sin chat:** La única comunicación escrita visible en pantalla son los avisos del sistema (`SystemNotice.tsx`).
3. **Animación de entrada (Intro), hub de módulos en Home (`/`) y tablero limpio:**
   - **Fondo negro continuo (`#000000`):** Aplicado desde `client/index.html` (`bg-black`, `theme-color: #000000`) para evitar destellos previos al montaje de React y mantener continuidad visual entre intro, Home, índices y tablero.
   - **Intro animada (`IntroAnimation.tsx`):** Se ejecuta **una sola vez por sesión** (`sessionStorage` → `logonauta_intro_seen = '1'`) al entrar a `/` sin redirección ni partida activa (se omite siempre al entrar directo a un enlace `/sala/:roomId` o al regresar de una partida). Secuencia pausada de ~8.65 s en SVG puro + CSS `@keyframes` con pausas perceptibles (~450–500 ms) entre cada bloque figura + palabra:
     1. Título **«Logonauta»** en blanco arriba del logo → pausa.
     2. **Pieza 1** (círculo celeste `#0EA5E9`, `cx="42" cy="58" r="28"`) entra desplazándose y girando → aparece **«Memorización»** en `#0EA5E9` → pausa.
     3. **Pieza 2** (círculo exterior blanco sólido `#FFFFFF`, `cx="50" cy="50" r="46"`, apilado por detrás de la pieza celeste en el SVG) entra desplazándose → aparece **«Abstracción»** en `#FFFFFF` → pausa.
     4. **Pieza 3** (puntero/haz con astro naranja `#F97316`) entra desplazándose y girando → al encajar aparece el núcleo central blanco (`#FFFFFF`) y **«Creación»** en `#F97316`.
     5. Pausa final de ~1.4 s con el logo ensamblado y las 3 palabras debajo (apiladas en columna en móvil `< sm` y en fila horizontal en `sm:+`), seguida de un desvanecimiento suave hacia el Home.
   - **Home principal (`HomeScreen.tsx`):** Muestra `SystemNotice` si corresponde, el texto **«¿Qué quieres hacer?»** y 5 botones minimalistas de texto con la estética sobria del botón de ajedrez: **Jugar**, **Leer**, **Aprender**, **Crear** y **Enseñar** (apilados en una columna cómoda en móvil `< sm` y distribuidos en fila en `sm:+`).
   - **Índices de módulos (con botón discreto «Volver» al Home):**
     - **Jugar:** Muestra los botones de **Ajedrez** (Caballo blanco `ChessPieceSvg` `type="n"` con etiqueta «Ajedrez»), **Sudoku** (ícono SVG discreto de cuadrícula `3×3` con etiqueta «Sudoku») y **Memory Matrix** (ícono SVG discreto de cuadrícula con casillas iluminadas y etiqueta «Memory Matrix»). Al pulsar Ajedrez se desbloquea `AudioContext` y abre `NewGameModal.tsx` (`room:create` → `/sala/:roomId`); al pulsar Sudoku abre `SudokuModeModal.tsx`; al pulsar Memory Matrix desbloquea `matrixAudio` e inicia directamente la partida local de 12 rondas.
     - **Leer, Aprender, Crear y Enseñar:** Muestran por ahora únicamente el texto centrado **«Prontamente»**.
   - **Tablero limpio (`GameScreen.tsx`):** Se omite `AppLogo` en el encabezado del tablero para dejar el área de juego aún más limpia (manteniendo el isotipo oficial en `favicon.svg` e iconos PWA).
4. **Sonidos minimalistas siempre activos (`chessAudio.ts`):** Precarga en segundo plano (al primer gesto del usuario) micro-muestras reales de madera en `/audio/*.mp3` reproducidas vía `AudioBufferSourceNode` (`playbackRate` `0.97–1.03`), con respaldo automático en síntesis Web Audio API si algún buffer aún no está disponible. El sonido de la jugada propia es inmediato y el de la jugada del oponente se sincroniza con el asentamiento de la animación de ~1 s (sin sonar en carga inicial ni reconexión).
5. **Enlaces a salas cerradas o inválidas:** Si un usuario abre `/sala/:roomId` (Ajedrez) o `/sudoku/:roomId` (Duelo Sudoku) de una partida inexistente, ya cerrada o llena, el cliente limpia la URL con `window.history.replaceState({}, '', '/')`, regresa a `/` (omitiendo `IntroAnimation`) y muestra el aviso del sistema correspondiente.

---

## 2. Estructura de sala en RAM y límites

Cada sala vive en `RoomManager` dentro de `rooms: Map<string, Room>` con índice inverso `socketToRoom: Map<string, string>` (O(1) para limpieza en desconexiones):

- **`id`:** 6 bytes aleatorios en `base64url` (validados por `/^[A-Za-z0-9_-]{6,32}$/`).
- **`hostSocketId` / `guestSocketId`:** IDs de socket actuales (o `null` si el puesto está libre o en ventana de gracia).
- **`hostToken` / `guestToken`:** Tokens efímeros de 16 bytes `base64url` (`/^[A-Za-z0-9_-]{16,64}$/`), verificados con `crypto.timingSafeEqual` para autorizar reconexión (`room:reconnect`) y cierre por beacon (`POST /api/rooms/beacon-exit`).
- **`chess`:** Instancia de `Chess` (`chess.js`) como única fuente de verdad del tablero.
- **`moves` y `moveSeq`:** Arreglo efímero de jugadas registradas en RAM (`ply`, `color`, `san`, `uci`, `fenBefore`, `fenAfter`) y contador monotónico `moveSeq` + `lastMove` (con `castleRook` para animación). `moves` solo se expone al cliente cuando `status === 'finished'` y se borra al destruirse la sala.
- **`opponentType` / `aiDifficulty`:** `'human'` (por defecto) o `'ai'` con dificultad `'easy' | 'medium' | 'hard'` (ejecutado localmente en el cliente con Stockfish WASM). Si se crea la sala como `'ai'`, nace directamente en `status: 'playing'`.
- **`gameMode` / `positionId` / `positionTitle`:** `'normal'` (FEN estándar) o `'short_challenge'` (posición temática validada en servidor con `chess.js` desde `themedPositions.ts`).
- **`analysisAbortControllers` / `cachedAnalysis`:** Mapas por color (`Partial<Record<PieceColor, ...>>`) para cancelar llamadas de `game:analyze` a Gemini al destruir la sala o apagar el servidor y evitar doble consumo si cada jugador reabre el modal.
- **`status`:** `'waiting' | 'playing' | 'finished'`.
- **`result`:** Presente solo cuando `status === 'finished'` (`checkmate`, `stalemate`, `threefold`, `insufficient_material`, `draw`).
- **Temporizadores por sala (4 referencias):** `warningTimer`, `closeTimer`, `hostDisconnectTimer`, `guestDisconnectTimer`.
- **Límites de capacidad global:** Si `rooms.size >= MAX_ACTIVE_ROOMS` (por defecto `500`) y el socket no reemplaza una sala propia, `createRoom()` rechaza con `SERVER_BUSY` y registra `WARNING` (`MAX_ROOMS_REACHED`). Para análisis post-partida con Gemini rige `MAX_CONCURRENT_ANALYSES` (por defecto `10`).

---

## 3. Roles y permisos

| Aspecto | Anfitrión (`host`) | Invitado (`guest`) | Tercero |
| :--- | :--- | :--- | :--- |
| **Color y orientación** | Blancas (`w`), abajo | Negras (`b`), tablero invertido | Rechazado (`ROOM_FULL`) |
| **Ingreso** | Home → Jugar → Ajedrez → `NewGameModal` (`room:create`) | Enlace `/sala/:roomId` (`room:join`) | Redirigido a `/` con aviso |
| **Botón «Enlace» / `InviteModal`** | Visible **únicamente en modo `1 vs 1`** mientras `status === 'waiting'` (`InviteModal` se abre al crear una sala `1 vs 1` y se cierra al unirse un invitado). Nunca visible en modo `Agente IA`. | No aplica | No aplica |
| **Botón «Alerta de riesgo»** | Visible **únicamente en modo `Agente IA + Normal`** tras la primera jugada (`moveSeq >= 1`) y desaparece al finalizar la partida (`status === 'finished'`). No disponible en `1 vs 1` ni en `Reto corto`. | No aplica | No aplica |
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
   - El anfitrión elige **Agente IA** y la dificultad (*Fácil*, *Medio*, *Difícil*) en `NewGameModal.tsx` antes de entrar al tablero (la sala se crea directamente con `opponentType = 'ai'` y `status = 'playing'`). El evento `room:invite_ai` se conserva retrocompatible en servidor para salas `waiting` existentes.
   - Calibración UCI en el Web Worker single-threaded lite del cliente:
     - **Fácil (`easy`):** `Skill Level = 2`, `depth = 5`, `movetime = 250 ms`.
     - **Medio (`medium`):** `Skill Level = 10`, `depth = 10`, `movetime = 600 ms`.
     - **Difícil (`hard`):** `Skill Level = 20`, `depth = 15`, `movetime = 1200 ms`.
   - Stockfish juega con **Negras (`b`)** en el navegador del anfitrión y envía la jugada calculada al servidor mediante `game:ai_move`; el servidor valida legalidad en `chess.js`, registra la jugada en `room.moves`, reinicia el timer 30 + 2 min y difunde `game:state` (disparando la animación de ~1 s). Si el anfitrión reconecta dentro de los 20 s de gracia y es turno de negras, el cliente retoma automáticamente el cálculo de Stockfish.
6. **Alerta de riesgo y vista fantasma de anticipación (exclusivo en `Agente IA + Normal`):**
   - Comienza **desactivada** al iniciar la partida. El botón superior **«Alerta de riesgo»** en `GameScreen.tsx` aparece únicamente después de la primera jugada (`moveSeq >= 1`), desaparece al finalizar la partida (`status === 'finished'`), se resalta visualmente cuando está activo y puede activarse o desactivarse en cualquier momento.
   - Cuando está activa y el jugador (`playerColor === 'w'`) intenta realizar una jugada legal:
     1. Antes de enviarla al servidor, el Web Worker local de Stockfish evalúa brevemente la posición previa y resultante (`~300–500 ms` total, `Skill Level = 20`, `MultiPV = 3` sobre la posición resultante).
     2. Solo si detecta un riesgo importante (**pérdida ≥ 150 cp**, pieza colgada o mate/jaque decisivo permitido al rival), intercepta la jugada y muestra un cuadro compacto con el texto **«¿Está seguro?»** y dos opciones:
        - **«Confirmar mi jugada»:** envía `game:move` al servidor y la partida continúa con normalidad.
        - **«Adivinar respuesta del rival»:** muestra una **vista fantasma** en `ChessBoard.tsx` (la jugada blanca queda pre-aplicada visualmente con pieza/casilla semitransparente, sin sugerencias legales) y permite al usuario mover la pieza negra que cree que responderá el rival:
          - **Si acierta** la mejor respuesta de Stockfish o una equivalencia táctica cercana (`≤ 60 cp` de la mejor línea o mate equivalente): aviso breve, se descarta su jugada de riesgo y vuelve a la posición original para reintentar su turno.
          - **Si no acierta:** aviso breve, se confirma automáticamente su jugada original en el servidor (`game:move`) y Stockfish ejecuta su respuesta real con la animación de ~1 s.
     3. Si la jugada no presenta riesgo importante (o si el usuario desactiva el botón / ocurre un error local de evaluación), se envía de inmediato al servidor sin interrupción.
7. **Reto corto / Posiciones temáticas (`themedPositions.ts`):**
   - Catálogo curado de posiciones iniciales temáticas (`id`, `title`, `description`, `fen`), disponible tanto en `1 vs 1` como en `Agente IA`.
   - El servidor valida estrictamente el `positionId` contra su catálogo curado y/o cualquier `initialFen` recibido mediante `chess.js` (FEN válido, ambos reyes presentes, turno inicial de Blancas `'w'` y partida no terminada), manteniendo la única fuente de verdad en RAM y cero base de datos.
8. **Fin de partida y análisis post-partida (`Stockfish` + `Gemini API`):**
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

---

## 7. Módulo Sudoku (Modo Solitario offline y Modo Duelo 1 vs 1 con Revancha)

1. **Flujo de entrada obligatorio (`SudokuModeModal.tsx`):**
   - Al seleccionar **Sudoku** dentro de **Jugar**, lo primero que aparece es un cuadro limpio centrado preguntando: **«¿Deseas jugar en Modo Solitario o Modo Duelo?»**.
   - **Modo Solitario:** Muestra selector de dificultad (*Fácil*, *Medio*, *Difícil*) e inicia la partida al instante en el cliente (100 % offline, sin crear sala en servidor, sin Socket.io ni BD).
   - **Modo Duelo (1 vs 1):** Muestra primero una pantalla explicativa clara y breve antes de crear la sala:
     - *¿En qué consiste?* Ambos jugadores reciben exactamente el mismo tablero al mismo tiempo. Gana quien lo complete correctamente primero. Durante la partida solo se muestra un indicador discreto del avance del rival (p. ej. `Rival: 28/81`), sin ver sus números.
     - *¿Cómo proceder?* 1. Elegir dificultad (*Fácil*, *Medio*, *Difícil*) y pulsar **«Crear sala»**. 2. Compartir el enlace de invitación (`InviteModal.tsx` con `navigator.share()`). 3. Esperar a que el oponente abra el enlace; la partida inicia automáticamente para ambos.
     - Botones: **«Volver»** y **«Crear sala»**.
2. **Diseño de tablero y reglas («cuaderno físico», `SudokuBoard.tsx`):**
   - Cuadrícula clásica `9×9` con bordes gruesos en los bloques `3×3`, pistas fijas diferenciadas visualmente de los números escritos por el usuario, **sin resaltado automático de errores en rojo ni pistas de la app**.
   - Teclado numérico táctil (`1–9` y **Borrar**) y soporte completo de teclado físico (`1–9`, `Backspace`/`Delete`, flechas de navegación y atajo para alternar notas).
   - Interruptor discreto **«Notas / Lápiz»** para anotar candidatos pequeños `1–9` en celdas vacías (al escribir un número definitivo se limpian las notas de esa celda).
   - Validación automática al completar las 81 casillas y también mediante botón discreto **«Comprobar»**. Si existen errores, se informa de forma neutra sin marcar en rojo ninguna casilla.
3. **Generación y validación (`sudokuGenerator.ts`, TypeScript puro):**
   - Backtracking con máscaras de bits y verificador de **solución única** (`countSolutions(board, 2) === 1`) sin dependencias externas.
   - Calibración de pistas iniciales por dificultad: **Fácil** (`38–42` pistas), **Medio** (`31–34` pistas), **Difícil** (`24–27` pistas).
   - Validación estricta verificando 81 enteros `1–9`, inmutabilidad de las pistas fijas del tablero inicial y validez completa de filas, columnas y bloques `3×3`.
4. **Arquitectura Modo Duelo 1 vs 1 y Revancha (`SudokuRoomManager` en RAM):**
   - Comparte el límite global `MAX_ACTIVE_ROOMS`, ventana de gracia de `20 s` (`sudoku:reconnect` con tokens efímeros comparados con `crypto.timingSafeEqual`), `POST /api/rooms/beacon-exit`, temporizador de inactividad `30 + 2 min` (reiniciado ante progreso, envío o solicitud de revancha), confirmación en 2 pasos (4 s) al salir y logs JSON por `logger.ts`.
   - **Sincronización justa:** Al crear la sala (`sudoku:create`), la sala queda en `waiting` sin tablero visible; al unirse el invitado (`sudoku:join`), el servidor genera el tablero único y emite `sudoku:start` simultáneamente a ambos jugadores.
   - **Indicador de avance (`Rival: X/81`):** Cuenta el total de casillas llenas sobre 81 (desde `pistasIniciales/81` hasta `81/81`), reportado por `sudoku:progress` sin transmitir jamás los números del tablero al rival.
   - **Validación y victoria (`sudoku:submit`):** El servidor es la única fuente de verdad; declara ganador (`sudoku:finished`) al primero que envíe una solución válida completa.
   - **Revancha (`sudoku:rematch_request`):** Al terminar el duelo, ambos jugadores ven **«Revancha»** y **«Salir»**. Quien pulsa **«Revancha»** ve *«Esperando al rival…»* y el otro recibe el aviso discreto *«Tu rival pide revancha»*. Cuando ambos aceptan, el servidor genera un nuevo tablero con la misma dificultad, reinicia el progreso al total de pistas del nuevo tablero (`pistasIniciales/81`) y arranca automáticamente vía `sudoku:start`.
   - **Roles de salida:** El anfitrión destruye la sala (`sudoku:end` → `sudoku:closed` para ambos); el invitado solo libera su asiento (`sudoku:leave` → `sudoku:opponent_left` al anfitrión, cancelando revanchas pendientes). Durante reconexiones de hasta 20 s, el cliente conserva localmente los números y notas del jugador.

---

## 8. Módulo Memory Matrix (1 jugador, 100 % en cliente)

1. **Progresión y estructura de partida (`matrixLevels.ts`):**
   - Cada partida consta de **12 rondas/jugadas** exactas (un único tablero por ronda), sin base de datos, sin Socket.io y sin historial persistente.
   - Si el usuario acierta la totalidad del patrón en una ronda, reinicia el contador de fallos consecutivos (`consecutiveFailures = 0`) y avanza al siguiente escalón de la tabla fija (hasta el nivel 12).
   - Si falla al menos una casilla o se le agota el tiempo de 15 s, incrementa `consecutiveFailures`:
     - Si acumula **3 fallos consecutivos** (`consecutiveFailures >= 3`) y está por encima de la etapa 1 (`levelIndex > 0`), baja una etapa (`levelIndex - 1`) y reinicia `consecutiveFailures = 0` para la nueva etapa.
     - En caso contrario (menos de 3 fallos seguidos o ya en la etapa 1), repite la misma etapa con un patrón aleatorio nuevo.
   - Al pulsar **«Jugar de nuevo»**, `consecutiveFailures` vuelve a `0`. En todos los casos el contador total de 12 jugadas avanza y la partida concluye al completar la ronda 12.
   - **Tabla de progresión fija (filas × columnas — casillas iluminadas — tiempo de exposición):**
     1. `3×3` — 3 casillas (`3.0 s`) · 2. `3×3` — 4 casillas (`3.0 s`) · 3. `4×4` — 5 casillas (`3.0 s`) · 4. `4×4` — 6 casillas (`3.0 s`) · 5. `5×5` — 7 casillas (`3.0 s`) · 6. `5×5` — 8 casillas (`3.0 s`) · 7. `6×6` — 9 casillas (`4.0 s`) · 8. `6×6` — 10 casillas (`4.0 s`) · 9. `6×6` — 11 casillas (`4.0 s`) · 10. `7×6` — 12 casillas (`5.0 s`) · 11. `7×6` — 13 casillas (`5.0 s`) · 12. `7×6` — 14 casillas (`5.0 s`).
2. **Flujo temporal, animaciones y audio por jugada (`MatrixScreen.tsx`, `MatrixBoard.tsx`, `matrixAudio.ts`):**
   1. **Entrada (`0.5 s`):** Animación CSS `slideInLeft` llevando el tablero al centro.
   2. **Pausa de posicionamiento (`1.0 s`):** Espera fija con el tablero centrado antes de iluminar.
   3. **Muestra del patrón (`3.0 s` en `3×3`/`4×4`/`5×5`, `4.0 s` en `6×6`, `5.0 s` en `7×6`):** Todas las casillas objetivo se iluminan simultáneamente en amarillo con efecto flip/fade de entrada y salida; al iniciar reproduce `multiselect.mp3`.
   4. **Turno del usuario (`15.0 s`):** Selección definitiva (sin deselección) mediante Pointer Events hasta completar la misma cantidad de casillas iluminadas; cada selección reproduce `select.mp3`. Al restar `≤ 5 s`, aparece un temporizador discreto y suena `low-time.mp3` una sola vez. Si expira el tiempo sin completar, suena `berserk.mp3` y termina el turno.
   5. **Revisión automática (`2.0 s`):** Al marcar la última casilla restante (o al agotarse los 15 s), se resaltan simultáneamente con el mismo efecto de entrada/salida: **verde** las casillas correctas seleccionadas, **rojo** las incorrectas seleccionadas y **amarillo** las casillas objetivo que quedaron sin seleccionar. Al finalizar por selección suena `error.mp3` si hubo al menos una incorrecta o `check.mp3` si todas fueron correctas. El tablero permanece visible `2.0 s`.
   6. **Salida (`0.5 s`):** Animación CSS `slideOutRight`. Si era la ronda 12, suena `game-end.mp3` y muestra un resumen minimalista (aciertos totales de 12 y máximo nivel alcanzado) con **«Jugar de nuevo»** y **«Volver»**; si no, inicia automáticamente la siguiente ronda con `slideInLeft`.
3. **Controles y limpieza:** Botón **«Salir»** con confirmación en 2 pasos (4 s) durante la partida activa y limpieza estricta de todos los `setTimeout` y `setInterval` al salir o desmontar `MatrixScreen.tsx`.
