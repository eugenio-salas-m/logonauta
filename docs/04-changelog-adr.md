# 04 — Registro de Decisiones de Arquitectura (ADR) y Changelog

Este archivo registra las decisiones técnicas vigentes de **Logonauta** y el historial de cambios relevantes del sistema.

---

## Decisiones de Arquitectura (ADRs)

### ADR-001: Estado exclusivamente en memoria RAM (sin base de datos ni autenticación)
- **Estado:** Aceptado y vigente.
- **Contexto:** El objetivo del producto es ajedrez inmediato sin distracciones, sin cuentas de usuario ni historial persistido.
- **Decisión:** Mantener todas las partidas, instancias de `chess.js`, tokens efímeros y temporizadores en un `Map<string, Room>` dentro del proceso Node.js (`server/src/rooms/roomManager.ts`), protegido por un tope configurable `MAX_ACTIVE_ROOMS` (default `500`) y limpieza automática por inactividad (30 + 2 min).
- **Consecuencias:** Latencia mínima, cero costo operativo de BD y privacidad total (las partidas desaparecen al cerrarse). Como contrapartida, un reinicio del contenedor termina las partidas en curso (notificando `SERVER_SHUTDOWN`) y exige instancia única en Cloud Run.

### ADR-002: Contenedor único en Google Cloud Run (`southamerica-west1`) con `--max-instances 1` y `--timeout 3600`
- **Estado:** Aceptado y vigente.
- **Contexto:** Al vivir el estado en RAM, el anfitrión y el invitado deben aterrizar siempre en el mismo proceso Node.js y mantener conexiones WebSocket largas.
- **Decisión:** Empaquetar `/client/dist` y `/server/dist` en una única imagen `node:22-alpine` multi-stage (`Dockerfile`) sin `devDependencies` ni `.js.map`, escuchando en `0.0.0.0:PORT` (`8080`), desplegada en **Google Cloud Run (`southamerica-west1`)** con `--max-instances 1` y `--timeout 3600`.
- **Consecuencias:** Arquitectura operativa simple y económica. Si en el futuro se requiriera escalado horizontal (`max-instances > 1`), será necesario introducir un adaptador distribuido (p. ej. Redis + `@socket.io/redis-adapter`) y externalizar el estado de las salas.

### ADR-003: Cloudflare Worker como Reverse Proxy frontal
- **Estado:** Aceptado y vigente.
- **Contexto:** Exponer Logonauta bajo dominio personalizado con enrutamiento limpio hacia el servicio en Cloud Run (`southamerica-west1`) preservando WebSockets y control de caché.
- **Decisión:** Colocar un Cloudflare Worker como reverse proxy transparente frente a Cloud Run, manteniendo passthrough completo para upgrades WebSocket (`/socket.io/*`) y endpoints dinámicos (`/health`, `/api/rooms/beacon-exit`), y respetando las cabeceras `Cache-Control` del origen. En Express se configura `app.set('trust proxy', 1)`.
- **Consecuencias:** Desacopla el dominio público del endpoint `.run.app` y simplifica futuras reglas de borde sin alterar el servidor Node.js.

### ADR-004: Reconexión controlada con ventana de gracia de 20 s y `beacon-exit`
- **Estado:** Aceptado y vigente.
- **Contexto:** En dispositivos móviles (iOS/Android), cambiar a WhatsApp para compartir el enlace de invitación o pasar de Wi-Fi a 4G corta brevemente el WebSocket. Además, Cloud Run corta forzosamente toda conexión WebSocket a los 60 minutos (`--timeout 3600`). Sin tolerancia, esos cortes destruirían partidas activas.
- **Decisión:**
  - Diferenciar desconexiones de transporte (ventana de gracia de `20 s` en RAM con tokens efímeros `hostToken`/`guestToken` comparados con `crypto.timingSafeEqual` y evento `room:reconnect`) de cierres explícitos.
  - Usar `pagehide` (`!event.persisted`) + `navigator.sendBeacon('/api/rooms/beacon-exit')` para destruir la sala (anfitrión) o liberar el puesto (invitado) de forma inmediata al cerrar la pestaña.
  - Incorporar `navigator.share()` en `InviteModal.tsx` para minimizar el cambio de app en móvil.
- **Consecuencias:** Sobrevive microcortes móviles y el techo de 60 min de Cloud Run sin violar la regla de cierre inmediato al cerrar la pestaña.

### ADR-005: Separación de permisos de salida y confirmación rápida en 2 pasos
- **Estado:** Aceptado y vigente.
- **Contexto:** Al usar enlaces públicos sin autenticación, permitir que un invitado destruya la sala con un toque exponía la partida del anfitrión a cierres accidentales o malintencionados.
- **Decisión:** Reservar la destrucción de la sala exclusivamente al anfitrión (**«Terminar juego»** → `game:end`, bloqueado en servidor para invitados) y dar al invitado el botón **«Salir de la partida»** (`room:leave`), que solo libera su lugar conservando el tablero. Ambos botones implementan confirmación inline de 2 pasos (4 s) sin modales extra.
- **Consecuencias:** Evita toques accidentales en móvil y protege la continuidad del tablero del anfitrión.

### ADR-006: Logs estructurados JSON en `stdout` para Google Cloud Logging
- **Estado:** Aceptado y vigente.
- **Contexto:** Cloud Run ingiere automáticamente líneas JSON escritas en `stdout` hacia Google Cloud Logging, interpretando `severity` y `jsonPayload`.
- **Decisión:** Implementar `server/src/utils/logger.ts` escribiendo una sola línea JSON por evento con campos reservados protegidos (`severity` en mayúsculas: `INFO`, `WARNING`, `ERROR`; `timestamp`; `event`; `message`; `memoryUsage` en MB) y serialización segura con `try/catch`. Canalizar `uncaughtException`, `unhandledRejection` y errores Express al mismo logger.
- **Consecuencias:** Observabilidad directa de creación/cierre de salas y consumo de memoria (`rssMb`, `heapUsedMb`) en GCP sin dependencias pesadas de logging.

### ADR-007: Cabeceras `Cache-Control` diferenciadas y PWA `autoUpdate`
- **Estado:** Aceptado y vigente.
- **Contexto:** Un `maxAge` uniforme en `express.static` podía cachear `sw.js` o `manifest.webmanifest`, dejando clientes en versiones desactualizadas tras desplegar.
- **Decisión:** Servir `index.html`, `sw.js`, `registerSW.js`, `manifest.webmanifest` y `/health` con `no-cache, no-store, must-revalidate`, y `/assets/*` (con hash de Vite) con `public, max-age=31536000, immutable`. Excluir `/socket.io`, `/health` y `/api/` de `navigateFallbackDenylist` en Workbox y comprobar actualizaciones del SW en `visibilitychange` solo cuando el usuario está fuera de una partida.
- **Consecuencias:** Despliegues nuevos se propagan de inmediato sin interrumpir partidas en curso ni interferir con WebSockets.

### ADR-008: Tablero propio en React + Tailwind + SVG (cero sugerencias)
- **Estado:** Aceptado y vigente.
- **Contexto:** El MVP prohíbe explícitamente sugerencias visuales de jugadas, historial y dependencias pesadas innecesarias, y utiliza React 19.
- **Decisión:** Implementar `ChessBoard.tsx` y `ChessPieceSvg.tsx` directamente en React + Tailwind + SVG, usando `chess.js` en cliente únicamente para renderizar el `FEN` y detectar intentos geométricos de coronación.
- **Consecuencias:** Cero conflictos de peerDependencies con React 19, bundle liviano y control estricto de la regla de cero distracciones.

### ADR-009: Drag & Drop táctil con Pointer Events en `ChessBoard.tsx`
- **Estado:** Aceptado y vigente.
- **Contexto:** El Drag & Drop HTML5 (`draggable`/`onDragStart`/`onDrop`) no funciona en pantallas táctiles móviles (iOS Safari y Android Chrome).
- **Decisión:** Reemplazar HTML5 DnD por Pointer Events (`onPointerDown`, `onPointerMove`, `onPointerUp`, `onPointerCancel`), `setPointerCapture` y `touch-action: none`, con umbral de arrastre (`6 px`) para preservar toque-a-toque y pieza fantasma flotante desplazada sobre el dedo en dispositivos táctiles, manteniendo cero sugerencias de jugadas legales.
- **Consecuencias:** Experiencia fluida y uniforme en desktop, tablets y teléfonos sin librerías externas.

### ADR-010: Agente IA en backend con Gemini API (`fetch` nativo + JSON estructurado + fallback + `AbortController`)
- **Estado:** Superado por ADR-012 y ADR-013.
- **Contexto:** Permitir jugar contra una IA en 3 niveles (*Fácil*, *Medio*, *Difícil*) sin exponer `GEMINI_API_KEY` al cliente ni añadir dependencias pesadas al contenedor.
- **Decisión:** Invocar la Gemini REST API (`v1beta/models/{model}:generateContent`, default `gemini-2.5-flash`) desde `server/src/ai/geminiAgent.ts` usando `fetch` nativo de Node 22 con cabecera `x-goog-api-key`, esquema JSON estricto (`responseSchema`), perfiles calibrados por dificultad y filtro táctico previo con `chess.js`.
- **Consecuencias:** Reemplazado en `v1.4.0` por Stockfish WASM en cliente para juego en vivo (mejor fuerza táctica real, 0 cuota API y 0 CPU en Cloud Run) y reorientado a `geminiAnalyzer.ts` para diagnóstico pedagógico post-partida.

### ADR-011: Identidad visual SVG unificada y botón principal icónico
- **Estado:** Aceptado y vigente.
- **Contexto:** Consolidar una marca visual coherente entre la UI React, el favicon y los iconos instalables de la PWA sin agregar dependencias ni ruido visual.
- **Decisión:** Adoptar el isotipo SVG oficial (`#0F172A`, `#0EA5E9`, `#F97316`, `#FFFFFF`) en `client/public/favicon.svg`, regenerar `icon-192.png` e `icon-512.png` desde la misma geometría vectorial para `manifest.webmanifest` / `apple-touch-icon` (con cache-busting `?v=2` en `client/index.html`), retirar `AppLogo` del encabezado de `GameScreen.tsx` (`v1.5.0`) y estructurar la pantalla inicial (`v1.6.0`) como un hub minimalista sobre fondo negro (`#000000`) con **«¿Qué quieres hacer?»** y 5 botones de módulos (*Jugar*, *Leer*, *Aprender*, *Crear*, *Enseñar*), ubicando el botón del Caballo blanco (`ChessPieceSvg` `type="n"`) con etiqueta *«Ajedrez»* dentro del índice de *Jugar*.
- **Consecuencias:** Identidad consistente en navegador, móvil y PWA manteniendo intactas las políticas de `Cache-Control` y el minimalismo del MVP.

### ADR-012: Motor IA local con Stockfish WASM (single-threaded lite) en Web Worker
- **Estado:** Aceptado y vigente.
- **Contexto:** Ejecutar jugadas IA mediante un LLM en backend consume cuota API por turno y añade latencia, mientras que ejecutar motores pesados en Cloud Run (`--max-instances 1`) compite por CPU con otras salas.
- **Decisión:** Ejecutar Stockfish WASM **single-threaded lite** en un Web Worker del navegador (`client/src/services/stockfishEngine.ts`) calibrado en 3 niveles (`easy`: Skill 2 / depth 5 / 250 ms; `medium`: Skill 10 / depth 10 / 600 ms; `hard`: Skill 20 / depth 15 / 1200 ms), validando cada jugada en el servidor mediante `game:ai_move` y `chess.js`. Los archivos `/stockfish/*` se sirven con `Cache-Control: public, max-age=31536000, immutable` + `application/wasm`, se excluyen del precaché inicial de Workbox y se cachean bajo demanda con `CacheFirst`.
- **Consecuencias:** Cero costo de API y cero CPU en Cloud Run durante las partidas IA, sin requerir cabeceras COOP/COEP (`SharedArrayBuffer`), manteniendo compatibilidad total con iOS, Android y Cloudflare Worker.

### ADR-013: Análisis post-partida híbrido (Stockfish cliente + Gemini API backend con `moves` efímeros en RAM)
- **Estado:** Aceptado y vigente.
- **Contexto:** Ofrecer retroalimentación útil al terminar una partida sin almacenar datos en BD ni mostrar historial de jugadas durante el juego.
- **Decisión:** Registrar un arreglo efímero `moves` en RAM dentro de `Room` (expuesto solo cuando `status === 'finished'` y eliminado al destruir la sala). Al pulsar «Analizar partida» (disponible para anfitrión e invitado al terminar), Stockfish WASM en cliente identifica únicamente los momentos críticos propios (`move.color === playerColor`) por caída de centipeones y los envía vía `game:analyze` a `server/src/ai/geminiAnalyzer.ts`. El backend resuelve el color por socket (`host → 'w'`, `guest → 'b'`), filtra defensivamente por `color === playerColor`, instruye explícitamente a Gemini a analizar solo a ese jugador con `responseSchema` en español (`summary`, `weaknesses[]`, `keyMistakes[]`), y mantiene caché en RAM y `analysisAbortControllers` independientes por color (abortados en `clearTimers()`), junto a `MAX_CONCURRENT_ANALYSES` y fallback estructurado local.
- **Consecuencias:** Evaluación exacta de motor combinada con explicación pedagógica en español, costo mínimo de Gemini (solo bajo demanda al terminar) y cumplimiento estricto de los invariantes de memoria y privacidad.

### ADR-014: Animación de ~1 segundo exclusiva para jugadas del oponente y repetición post-partida (`ChessBoard.tsx`)
- **Estado:** Aceptado y vigente.
- **Contexto:** En partidas rápidas o contra Stockfish, el cambio instantáneo del `FEN` dificulta seguir visualmente qué pieza movió el oponente sin violar la regla de cero resaltados persistentes. Además, en el análisis post-partida, visualizar cada error clave y su alternativa sobre la posición exacta acelera la comprensión sin añadir historial en vivo.
- **Decisión:** Emitir `moveSeq` y `lastMove` (incluyendo `castleRook` para enroque) desde el servidor y reproducir en `ChessBoard.tsx` una animación de ~1000 ms (250 ms resaltado origen → 500 ms desplazamiento en capa SVG flotante `translate3d` → 250 ms asentamiento y limpieza total) únicamente cuando `lastMove.color !== playerColor` en partida activa (`interactive={true}`). En `AnalysisModal.tsx`, reutilizar el mismo componente en modo solo lectura (`interactive={false}`) con prop `replay` para animar la jugada cometida y la mejor opción de Stockfish desde `moves: RecordedMove[]`.
- **Consecuencias:** Lectura inmediata de jugadas rivales y repetición interactiva en análisis post-partida sin dependencias nuevas ni cambios de protocolo, conservando el tablero limpio tras cada asentamiento.

### ADR-015: Alerta de riesgo y vista fantasma de anticipación 100% en cliente (`Agente IA + Normal`)
- **Estado:** Aceptado y vigente.
- **Contexto:** Permitir entrenamiento táctico activo contra Stockfish en partidas normales (detectando blunders antes de enviarlos y practicando el cálculo de la amenaza rival) sin añadir carga en Cloud Run, sin consumir cuota de Gemini ni introducir sugerencias pasivas en el tablero.
- **Decisión:** Ejecutar `evaluateCandidateMove()` en el Web Worker local de Stockfish (`~300–500 ms`, `MultiPV = 3` en `fenAfter`) cuando el toggle **«Alerta de riesgo»** está activo (exclusivo de `Agente IA + Normal`, disponible tras la 1.ª jugada y oculto al terminar). Ante pérdida `≥ 150 cp` o mate permitido, se intercepta el envío a `game:move` y se ofrece **«Confirmar mi jugada»** o **«Adivinar respuesta del rival»** sobre una vista fantasma en `ChessBoard.tsx` (aceptando equivalencias tácticas `≤ 60 cp` de la mejor respuesta). Todo el estado es efímero en cliente con `AbortController` propio.
- **Consecuencias:** Entrenamiento de cálculo sin distracciones ni costo de backend, manteniendo intacta la única fuente de verdad en RAM del servidor.

### ADR-016: Audio con micro-muestras reales de madera (+ respaldo Web Audio API) y posiciones temáticas curadas sin base de datos
- **Estado:** Aceptado y vigente.
- **Contexto:** Mejorar la sensación táctil de juego con golpes orgánicos reales de piezas de madera y permitir partidas rápidas desde posiciones temáticas (*Reto corto*) sin introducir base de datos ni romper el precaché PWA.
- **Decisión:**
  - Implementar `client/src/services/chessAudio.ts` precargando en segundo plano (`fetch` + `decodeAudioData` al primer gesto del usuario) micro-muestras estáticas en `client/public/audio/*.mp3` (`move.mp3`, `capture.mp3`, `castle.mp3`, `check.mp3`, `promotion.mp3`, `game-end.mp3`), reproducidas vía `AudioBufferSourceNode` con microvariación de `playbackRate` (`0.97–1.03`), doble disparo de `move.mp3` (`+80 ms`) para enroque si falta `castle.mp3`, y respaldo automático a síntesis Web Audio API si algún buffer aún no está cargado. Workbox incluye `mp3` en `globPatterns` y excluye `/^\/audio\//` de `navigateFallbackDenylist`; Express sirve `/audio/*.mp3` con `Content-Type: audio/mpeg` y `Cache-Control: public, max-age=86400` (y `404` sin caché si falta).
  - Definir un catálogo estático curado (`client/src/data/themedPositions.ts` y `server/src/data/themedPositions.ts`) validado estrictamente en backend mediante `chess.js` al crear la sala (`room:create`).
- **Consecuencias:** Sonido realista de madera con latencia cero y tolerancia total a fallos o ausencia parcial de muestras, manteniendo intactas las políticas de caché de la PWA y cero persistencia.

### ADR-017: Intro animada en SVG puro + CSS `@keyframes` controlada por `sessionStorage`
- **Estado:** Aceptado y vigente.
- **Contexto:** Presentar la identidad y los 3 pilares conceptuales de Logonauta (*Memorización*, *Abstracción*, *Creación*) al abrir la aplicación sin añadir dependencias externas, sin penalizar el precaché Workbox ni interrumpir partidas o enlaces de invitación.
- **Decisión:** Implementar `client/src/components/IntroAnimation.tsx` con SVG inline y `@keyframes` CSS puros (~8.65 s totales con pausas perceptibles entre bloques sobre fondo `#000000` y soporte `prefers-reduced-motion`), apilando el círculo exterior blanco sólido (`r="46"`) por detrás de la pieza celeste en el DOM SVG para enmarcarla al encajar. Persistir `logonauta_intro_seen = '1'` en `sessionStorage` para reproducirla una sola vez por sesión y omitirla siempre en accesos directos a `/sala/:roomId` o al regresar de una partida.
- **Consecuencias:** Animación fluida con 0 KB de assets externos y 0 impacto en backend/WebSockets, garantizando acceso instantáneo a enlaces de invitación.

### ADR-018: Módulo Sudoku en TypeScript puro (Solitario offline + Duelo 1 vs 1 con `SudokuRoomManager` en RAM)
- **Estado:** Aceptado y vigente.
- **Contexto:** Incorporar Sudoku dentro del índice *Jugar* manteniendo cero base de datos, cero chat, cero dependencias pesadas y todos los invariantes de Cloud Run (`--max-instances 1`), PWA y reconexión.
- **Decisión:**
  - Implementar un generador y validador de solución única en TypeScript puro (`sudokuGenerator.ts`, compartido/espejado en `client/` y `server/`, 0 dependencias externas) con calibración por pistas iniciales (*Fácil* `38–42`, *Medio* `31–34`, *Difícil* `24–27`).
  - Ejecutar el **Modo Solitario** 100 % offline en el navegador y el **Modo Duelo 1 vs 1** en un `SudokuRoomManager` dedicado en RAM (`/sudoku/:roomId`) que comparte `MAX_ACTIVE_ROOMS`, `POST /api/rooms/beacon-exit`, ventana de gracia de `20 s`, timer de inactividad `30 + 2 min`, apagado `SIGTERM` y logs JSON por `logger.ts`.
  - Mantener el diseño estilo cuaderno físico (`SudokuBoard.tsx`, sin resaltado rojo automático de errores ni pistas), reportar únicamente `celdas llenas totales / 81` (`Rival: X/81`) sin exponer los números del rival, validar soluciones completas exclusivamente en el servidor (`sudoku:submit`) y soportar revancha mutua (`sudoku:rematch_request` → nuevo tablero vía `sudoku:start`).
- **Consecuencias:** Cero riesgo de regresión sobre el módulo de Ajedrez, cero impacto en caché/Workbox y generación instantánea en memoria (`< 15 ms`).

### ADR-019: Módulo Memory Matrix 100 % en cliente con máquina de estados temporal y audio Web Audio API
- **Estado:** Aceptado y vigente.
- **Contexto:** Incorporar un juego de memoria visoespacial de 1 jugador dentro del índice *Jugar* manteniendo cero base de datos, cero carga de backend y limpieza total de temporizadores.
- **Decisión:** Implementar `matrixLevels.ts`, `matrixAudio.ts`, `MatrixBoard.tsx` y `MatrixScreen.tsx` completamente en `/client` usando animaciones CSS puras (`slideInLeft`, `slideOutRight` y flip/fade 3D para muestra de `3 s`/`4 s`/`5 s` según tamaño y revisión de `2 s` en verde/rojo/amarillo), Pointer Events para selección táctil definitiva y precarga Web Audio API desde `/audio/*.mp3` (ya cubiertos por Workbox `globPatterns` y Express `audio/mpeg`). Toda referencia de `setTimeout` / `setInterval` se centraliza y limpia al cambiar de fase, reiniciar o desmontar el componente.
- **Consecuencias:** Latencia cero, experiencia fluida en móvil y desktop, cero cambios en `/server` ni en el protocolo Socket.io.

---

## Changelog técnico

### v1.8.1 — Regla de descenso por 3 fallos consecutivos en Memory Matrix
- **Progresión adaptativa (`MatrixScreen.tsx`):** Incorporado contador `consecutiveFailures` por etapa. Al acertar se reinicia a `0` y avanza de etapa; al fallar o expirar los `15 s` se incrementa, y al alcanzar `3` fallos consecutivos con `levelIndex > 0` desciende una etapa reiniciando el contador a `0` (manteniendo el total fijo de 12 jugadas por partida y reiniciando en `0` con *«Jugar de nuevo»*).

### v1.8.0 — Módulo Memory Matrix (1 jugador, 100 % en cliente)
- **Navegación (`HomeScreen.tsx`, `App.tsx`):** Botón minimalista **Memory Matrix** junto a **Ajedrez** y **Sudoku** en el índice *Jugar* (ícono SVG discreto de cuadrícula iluminada + etiqueta «Memory Matrix»), desbloqueando audio en el primer gesto.
- **Progresión y flujo temporal (`matrixLevels.ts`, `MatrixBoard.tsx`, `MatrixScreen.tsx`, `index.css`):** Partidas de 12 rondas exactas sobre la tabla fija de 12 niveles (`3×3/3` hasta `7×6/14`, sin tablero `8×7`) con avance por acierto total y repetición de dificultad con patrón nuevo ante fallo o timeout; secuencia completa (`slideInLeft` 0.5 s → pausa 1.0 s → patrón amarillo `3.0 s` en `3×3`/`4×4`/`5×5`, `4.0 s` en `6×6` y `5.0 s` en `7×6` → turno 15 s con aviso en `≤ 5 s` → revisión 2.0 s en verde/rojo/amarillo → `slideOutRight` 0.5 s → resumen final con *«Jugar de nuevo»* y *«Volver»*), botón **«Salir»** con confirmación de 2 pasos y limpieza total de timers al salir/desmontar.
- **Audio dedicado (`matrixAudio.ts`):** Reproducción Web Audio API desde `client/public/audio/` (`multiselect.mp3`, `select.mp3`, `low-time.mp3`, `berserk.mp3`, `error.mp3`, `check.mp3`, `game-end.mp3`) con manejo silencioso de errores.

### v1.7.0 — Módulo Sudoku (Modo Solitario offline + Modo Duelo 1 vs 1 con Revancha)
- **Navegación y entrada (`HomeScreen.tsx`, `SudokuModeModal.tsx`, `App.tsx`):** Botón minimalista de **Sudoku** junto a **Ajedrez** en el índice *Jugar*, cuadro inicial obligatorio (*Modo Solitario* vs *Modo Duelo*), pantalla explicativa previa al Duelo y soporte de ruta directa `/sudoku/:roomId` omitiendo `IntroAnimation`.
- **Generador y validador (`sudokuGenerator.ts`):** Motor propio en TypeScript puro (0 dependencias) con garantía de solución única en 3 dificultades (*Fácil*, *Medio*, *Difícil*) y validación estricta de pistas fijas y reglas 9×9.
- **Tablero estilo cuaderno físico (`SudokuBoard.tsx`, `SudokuScreen.tsx`):** Cuadrícula 9×9 con bloques 3×3 marcados, teclado numérico táctil (`1–9` + Borrar), teclado físico, interruptor **«Notas / Lápiz»**, validación al completar 81 casillas o con **«Comprobar»** sin errores marcados en rojo, e indicador discreto `Rival: X/81` en Duelo.
- **Duelo 1 vs 1 en RAM y Revancha (`sudokuRoomManager.ts`, `registerSudokuHandlers.ts`, `useSudokuRoom.ts`, `server/src/index.ts`):** Eventos `sudoku:create`, `sudoku:join`, `sudoku:start`, `sudoku:progress`, `sudoku:submit`, `sudoku:rematch_request`, `sudoku:reconnect`, `sudoku:leave` y `sudoku:end` integrados con `MAX_ACTIVE_ROOMS`, `beacon-exit`, gracia de 20 s, timer 30 + 2 min, confirmación 2 pasos al salir, `SIGTERM` y logs JSON estructurados.

### v1.6.1 — Ajustes de tipografía, diseño responsivo móvil y ritmo pausado en intro
- **Tipografía ampliada (`IntroAnimation.tsx`, `HomeScreen.tsx`):** Escala tipográfica más clara y legible para *«Logonauta»*, *Memorización / Abstracción / Creación*, *«¿Qué quieres hacer?»*, los 5 botones de módulos, *«Ajedrez»*, *← Volver* y *«Prontamente»*.
- **Responsividad móvil (`IntroAnimation.tsx`, `HomeScreen.tsx`):** En `< sm`, las 3 palabras de la intro y los 5 botones del Home se apilan verticalmente en una sola columna con ancho cómodo para pulgar, conservando la fila horizontal en `sm:+`.
- **Ritmo pausado (`IntroAnimation.tsx`, `index.css`):** Secuencia ampliada a ~8.65 s con pausas perceptibles de 450–500 ms entre cada bloque figura + palabra, pausa final de ~1.4 s y fade-out de 750 ms sincronizado con `setTimeout` limpiado al desmontar.

### v1.6.0 — Hub de 5 módulos en Home e Intro animada (SVG + CSS)
- **Intro animada (`IntroAnimation.tsx`, `index.css`, `App.tsx`):** Secuencia de ~5.2 s en SVG puro + CSS `@keyframes` sobre fondo negro (`#000000`) ensamblando las 3 piezas del logo junto a *«Logonauta»*, *«Memorización»* (`#0EA5E9`), *«Abstracción»* (`#FFFFFF`) y *«Creación»* (`#F97316`), ejecutada una sola vez por sesión vía `sessionStorage` (`logonauta_intro_seen`) y omitida en accesos directos `/sala/:roomId` o al volver desde una partida.
- **Estructura de módulos (`HomeScreen.tsx`):** Pantalla principal con **«¿Qué quieres hacer?»** y 5 botones minimalistas de texto (*Jugar*, *Leer*, *Aprender*, *Crear*, *Enseñar*). El índice de **Jugar** muestra el botón del Caballo blanco con etiqueta *«Ajedrez»* manteniendo intacto el flujo `NewGameModal.tsx → /sala/:roomId`; los otros 4 módulos muestran *«Prontamente»* con opción discreta para volver al Home.
- **Fondo negro continuo (`client/index.html`, `client/vite.config.ts`):** `bg-black` y `theme-color: #000000` desde el primer frame.

### v1.5.1 — Muestras reales de madera en audio (`.mp3` estáticos + respaldo sintético Web Audio API)
- **Audio híbrido (`client/src/services/chessAudio.ts`):** Precarga en segundo plano (`fetch` + `decodeAudioData` tras el primer gesto) de `/audio/move.mp3`, `/audio/capture.mp3`, `/audio/castle.mp3`, `/audio/check.mp3`, `/audio/promotion.mp3` y `/audio/game-end.mp3` en un `Map<ChessSoundType, AudioBuffer>`, reproducción con `AudioBufferSourceNode` y `playbackRate` orgánico (`0.97–1.03`), doble disparo de `move.mp3` (`+80 ms`) para enroque si falta `castle.mp3`, y respaldo automático a la síntesis Web Audio API si algún archivo aún no está disponible.
- **PWA y Express (`client/vite.config.ts`, `server/src/index.ts`):** Workbox `globPatterns` ampliado a `**/*.{js,css,html,mp3}` y `/^\/audio\//` agregado a `navigateFallbackDenylist`; Express sirve `/audio/*.mp3` con `Content-Type: audio/mpeg` y `Cache-Control: public, max-age=86400`, devolviendo `404` sin caché si el archivo no existe en lugar del fallback SPA `index.html`.

### v1.5.0 — Configuración previa de partida, Alerta de riesgo con vista fantasma, audio Web Audio API y Reto corto
- **Cuadro previo y visibilidad estricta (`NewGameModal.tsx`, `HomeScreen.tsx`, `GameScreen.tsx`, `room:create`):** El botón del Caballo blanco abre un cuadro limpio con dos secciones (**Tipo de oponente:** `1 vs 1` / `Agente IA` con 3 niveles; **Modo de juego:** `Normal` / `Reto corto`). En el tablero, **«Enlace»** solo aparece en `1 vs 1` (`waiting`), **«Alerta de riesgo»** solo en `Agente IA + Normal` tras la 1.ª jugada hasta finalizar la partida, y se retira `AppLogo` del encabezado del tablero.
- **Alerta de riesgo y vista fantasma (`stockfishEngine.ts`, `ChessBoard.tsx`, `useChessRoom.ts`, `GameScreen.tsx`):** Evaluación corta local (`~300–500 ms`, `MultiPV = 3`, umbral `≥ 150 cp` o mate permitido) con confirmación **«¿Está seguro?»** (**«Confirmar mi jugada»** / **«Adivinar respuesta del rival»** en vista fantasma con tolerancia `≤ 60 cp`, descartando la jugada al acertar o confirmándola al fallar).
- **Audio minimalista (`chessAudio.ts`, `LastMoveInfo.captured`):** Síntesis Web Audio API nativa (sin `.mp3`/`.wav`) para movimiento, captura, enroque, jaque y coronación/fin de partida, con desbloqueo en el primer gesto móvil y sincronización con el asentamiento de la animación rival.
- **Reto corto / Posiciones temáticas (`themedPositions.ts`, `roomManager.ts`, `registerHandlers.ts`, `geminiAnalyzer.ts`):** Colección curada de posiciones iniciales temáticas disponibles en `1 vs 1` y `Agente IA`, con validación estricta en servidor vía `chess.js` y contexto en análisis post-partida.

### v1.4.3 — Aislamiento estricto por color en análisis post-partida (Humano vs. Humano)
- **Filtro exclusivo en cliente (`stockfishEngine.ts`):** `analyzeGameMoves` evalúa solo las posiciones necesarias para `playerColor` y filtra estrictamente `move.color === playerColor`, eliminando el relleno con errores del oponente.
- **Defensa en profundidad y concurrencia por color (`registerHandlers.ts`, `roomManager.ts`, `geminiAnalyzer.ts`):** Filtrado backend de `criticalMoments` por el color derivado del socket (`hostSocketId → 'w'`, `guestSocketId → 'b'`), validación cruzada con `room.moves` y `parseGeminiAnalysis` acotado estrictamente a los momentos del jugador. Separación de `analysisAbortControllers` por color (`Partial<Record<PieceColor, AbortController>>`, limpiados todos en `clearTimers`) para permitir análisis independientes de anfitrión e invitado en la misma sala sin colisión. Prompt de Gemini reforzado para enfocar `summary`, `weaknesses[]` y `keyMistakes[]` únicamente en las jugadas del solicitante.

### v1.4.2 — Repetición animada de errores clave en análisis post-partida
- **Modo solo lectura en tablero (`ChessBoard.tsx`):** Agregadas props opcionales `interactive?: boolean` (default `true`), `className?: string` y `replay` para reutilizar la animación de ~1000 ms (enroque, coronación y orientación `w`/`b`) sobre cualquier posición `fenBefore → fenAfter` sin afectar las reglas de partida en vivo.
- **Vista previa interactiva (`AnalysisModal.tsx`, `GameScreen.tsx`):** Tarjetas clicables de `keyMistakes[]` en modo **acordeón** (una sola expandida a la vez, desplegada de forma inline inmediatamente debajo de la tarjeta seleccionada con `scrollIntoView({ behavior: 'smooth', block: 'nearest' })`), ícono discreto de reproducción, tablero compacto de solo lectura que anima automáticamente al abrir, botón **«Repetir»**, toggle **«Ver mejor opción»** / **«Ver jugada hecha»** y limpieza automática del estado local al colapsar la tarjeta o cerrar el modal.
- **Mapeo exacto por `ply` (`types/socket.ts`, `geminiAnalyzer.ts`):** Campo opcional retrocompatible `ply?: number` en `GameAnalysisMistake` para vincular cada tarjeta de forma exacta con `moves: RecordedMove[]` sin ambigüedad entre blancas y negras del mismo `moveNumber`.

### v1.4.1 — Mejora de legibilidad del análisis post-partida en español cotidiano
- **Contrato de análisis (`types/socket.ts`, `stockfishEngine.ts`, `registerHandlers.ts`):** `CriticalMomentInput` y `GameAnalysisMistake` incorporan explícitamente `pieceName`, `from`, `to`, `bestPieceName`, `bestFrom`, `bestTo`, `risk` y `betterOption`.
- **Prompt y respaldo (`geminiAnalyzer.ts`):** Explicaciones redactadas en español cotidiano sin depender de notación SAN críptica, indicando pieza movida, casillas origen/destino, riesgo provocado y mejor alternativa.
- **Tarjetas escaneables (`AnalysisModal.tsx`):** Cada momento crítico muestra encabezado con jugada, severidad y `Pieza: origen → destino`, seguido de líneas diferenciadas para *Qué provocó / Riesgo* y *Mejor opción*.

### v1.4.0 — Stockfish WASM en cliente, análisis post-partida con Gemini y animación de jugadas rivales
- **Stockfish WASM (`stockfishEngine.ts`, `vite.config.ts`, `server/src/index.ts`):** Migración de los 3 niveles de IA (*Fácil*, *Medio*, *Difícil*) a Stockfish single-threaded lite en Web Worker, nuevo evento `game:ai_move`, MIME `application/wasm`, caché inmutable en `/stockfish/*` y `CacheFirst` en Workbox fuera del precaché inicial.
- **Análisis post-partida (`geminiAnalyzer.ts`, `AnalysisModal.tsx`, `game:analyze`):** Arreglo efímero `moves` en RAM (solo al finalizar), botón **«Analizar partida»** para ambos roles en `status === 'finished'`, barrido táctico local en Stockfish (3–5 momentos críticos) y diagnóstico estructurado en español con Gemini API (`summary`, `weaknesses[]`, `keyMistakes[]`) con caché en RAM, `AbortController` y fallback local.
- **Animación del oponente (`ChessBoard.tsx`):** Secuencia de ~1000 ms (250 ms origen / 500 ms desplazamiento SVG `translate3d` / 250 ms asentamiento limpio) exclusiva para movimientos rivales con soporte de enroque, coronación y orientación `w`/`b`.

### v1.3.2 — Calibración de niveles IA y filtro táctico previo con `chess.js`
- **Nivel Fácil (`geminiAgent.ts`):** Reducida la temperatura de `0.9` a `0.55`, agregado `thinkingBudget: 128` y refinado el prompt para juego principiante coherente (evitando regalar la dama gratis en 1 jugada salvo imprecisiones leves) y fallback menos ruidoso.
- **Nivel Difícil (`geminiAgent.ts`):** Ajustada la temperatura a `0.05`, incrementado `thinkingBudget` a `2048` en Gemini 2.5 y añadido checklist táctico obligatorio en `systemInstruction` (mates en 1, piezas colgadas propias/rivales, control del centro y desarrollo).
- **Filtro previo ligero (`chess.js`):** En `medium` y `hard`, evaluación táctica previa en 1 jugada para ejecutar mate en 1 inmediato, descartar jugadas que permiten mate en 1 rival o blunders graves de material (`Δ ≤ -3` si hay alternativas seguras) y priorizar las candidatas enviadas a Gemini.

### v1.3.1 — Ajuste de minimalismo en pantalla inicial y cache-busting de iconos
- **Pantalla inicial (`HomeScreen.tsx`):** Retirado `AppLogo` para dejar exclusivamente el botón principal icónico (Caballo blanco con `aria-label="Jugar"` y `sr-only`) y `SystemNotice` si corresponde, manteniendo `AppLogo` (`24×24`) en `GameScreen.tsx`.
- **Cache-busting (`client/index.html`):** Agregado `?v=2` a `/favicon.svg?v=2` y `/icon-512.png?v=2` (`apple-touch-icon`) para invalidar caché de navegadores y borde Cloudflare.

### v1.3.0 — Identidad visual SVG y botón «Jugar» icónico
- **Marca y PWA (`favicon.svg`, `AppLogo.tsx`, `icon-192.png`, `icon-512.png`, `index.html`):** Nuevo isotipo SVG oficial aplicado en favicon, iconos PWA rasterizados con antialiasing, `apple-touch-icon`, `HomeScreen.tsx` y encabezado discreto (`24×24`) de `GameScreen.tsx`.
- **Pantalla inicial (`HomeScreen.tsx`):** Botón principal minimalista con ícono de Caballo blanco (`ChessPieceSvg` `type="n"`), texto oculto `sr-only` y `aria-label="Jugar"`.

### v1.2.0 — Drag & Drop táctil (Pointer Events) y Agente IA (Gemini API)
- **Interacción móvil (`ChessBoard.tsx`):** Reemplazo de HTML5 DnD por Pointer Events (`setPointerCapture`, `touch-action: none`) con pieza fantasma flotante desplazada sobre el dedo en táctil y toque-a-toque conservado como respaldo, sin sugerencias visuales.
- **Agente IA en backend (`geminiAgent.ts`, `roomManager.ts`, `GameScreen.tsx`):** Botón **«Invitar IA»** junto a **«Enlace»** (solo anfitrión en `waiting`) con 3 radio buttons (*Fácil*, *Medio*, *Difícil*), eventos `room:invite_ai` y `room:ai_thinking`, salida JSON estructurada de Gemini con lista de jugadas legales UCI, validación estricta en `chess.js`, `AbortController` integrado en `clearTimers()`, fallback legal garantizado y nuevas variables `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_TIMEOUT_MS` y `MAX_ACTIVE_AI_ROOMS`.

### v1.1.0 — Endurecimiento pre-despliegue a Google Cloud Run
- **Caché y PWA (P0):** Políticas diferenciadas de `Cache-Control` en `server/src/index.ts`, exclusión `/^\/api\//` en Workbox y comprobación de actualización del SW solo fuera de partida.
- **Resiliencia móvil y tope de 60 min (P0):** Ventana de gracia de 20 s (`RECONNECT_GRACE_MS`) con `room:reconnect` y tokens efímeros, `POST /api/rooms/beacon-exit` en `pagehide`, reconexión controlada en `socket.io-client` y soporte `navigator.share()` en `InviteModal.tsx`.
- **Estabilidad y memoria (P1):** Validación defensiva de payloads en `game:move` (`INVALID_PAYLOAD`), propagación de `previousDisconnect` al cambiar de sala en `joinRoom()` y apagado `SIGTERM` idempotente con aviso `SERVER_SHUTDOWN` y cierre limpio de sockets/keep-alive.
- **Negocio, seguridad y observabilidad (P2/P3):** Botón «Salir de la partida» (`room:leave`) para el invitado, confirmación rápida en 2 pasos (4 s) para ambos roles, `0.0.0.0` + `trust proxy`, límite `MAX_ACTIVE_ROOMS`, handlers globales de error a `logger.error()`, protección de campos reservados en `logger.ts`, eliminación de `cors` en producción y `sourceMap: false`.

### v1.0.0 — MVP inicial
- Implementación full-stack TypeScript (`/client` React + Vite + Tailwind + PWA + `chess.js`, `/server` Node + Express + Socket.io + `chess.js`).
- Salas efímeras en RAM para máximo 2 jugadores, pantalla inicial minimalista con botón «Jugar», modal de invitación, tablero sin sugerencias/historial/chat, temporizador de inactividad 30 + 2 min, logs JSON en `stdout` y `Dockerfile` multi-stage.
