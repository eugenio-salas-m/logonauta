# 01 — Arquitectura Técnica

Este documento describe la arquitectura real implementada en el repositorio de **Logonauta**, su stack, el flujo de red en producción (Cloudflare Worker + Google Cloud Run), las políticas de caché HTTP y la configuración PWA.

---

## 1. Visión general

Logonauta es una aplicación web full-stack en TypeScript de ajedrez en tiempo real **sin distracciones**:

- **Estado volátil en RAM:** Toda la lógica de salas de Ajedrez (`server/src/rooms/roomManager.ts`) y de duelos Sudoku (`server/src/rooms/sudokuRoomManager.ts`), tableros (`chess.js` y `sudokuGenerator.ts`), tokens efímeros de reconexión y temporizadores vive exclusivamente en memoria del proceso Node.js bajo un tope global compartido (`MAX_ACTIVE_ROOMS`). No existe base de datos ni capa de autenticación. El Modo Solitario de Sudoku corre 100 % offline en el cliente sin tocar el servidor.
- **Monolito desplegable en un único puerto:** En producción, el servidor Express (`server/src/index.ts`) sirve tanto los archivos estáticos compilados del cliente (`/client/dist`) con fallback SPA como el servidor WebSocket de Socket.io y los endpoints HTTP auxiliares (`/health`, `/api/rooms/beacon-exit`) sobre el mismo puerto (`PORT`, por defecto `8080`).

```mermaid
flowchart LR
    subgraph Client_Browser["Navegador / PWA (Cliente React)"]
        UI["UI React + ChessBoard (Pointer Events + Animación)"]
        SF["Web Worker: Stockfish WASM (single-threaded lite)"]
        UI <-->|UCI: jugadas IA + análisis táctico| SF
    end
    UI -->|HTTPS / WSS| CF["Cloudflare Worker (Reverse Proxy)"]
    CF -->|HTTPS / WSS| CR["Google Cloud Run (southamerica-west1, max-instances: 1)"]
    subgraph CR_Container["Contenedor Node 22 Alpine (:8080)"]
        EX["Express (Estáticos + /stockfish WASM + SPA + /health + /api)"]
        IO["Socket.io Server"]
        RM["RoomManager (Ajedrez RAM) + SudokuRoomManager (Duelo RAM)"]
        AN["GeminiAnalyzer (fetch nativo + AbortController)"]
        LOG["Logger JSON (stdout -> Cloud Logging)"]
    end
    CR --> EX
    CR --> IO
    IO --> RM
    EX --> RM
    RM -->|Solo post-partida: game:analyze| AN
    AN -->|HTTPS + x-goog-api-key| GEM["Gemini API (generativelanguage.googleapis.com)"]
    RM --> LOG
    AN --> LOG
```

---

## 2. Stack tecnológico actual

### Frontend (`/client`)
- **Framework:** React `^19.0.0` + React DOM `^19.0.0`
- **Lenguaje y bundler:** TypeScript `^5.7.2` + Vite `^6.0.7` (`@vitejs/plugin-react ^4.3.4`)
- **Estilos:** Tailwind CSS `^3.4.17` + PostCSS `^8.4.49` + Autoprefixer `^10.4.20`
- **PWA:** `vite-plugin-pwa ^0.21.1` (Workbox en modo `generateSW`)
- **Tiempo real y ajedrez:** `socket.io-client ^4.8.1`, `chess.js ^1.1.0`
- **Motor IA y análisis táctico en navegador:** Stockfish WASM **single-threaded lite** (`stockfish`) ejecutado en un Web Worker dedicado (`client/src/services/stockfishEngine.ts`). Al ser single-threaded no utiliza `SharedArrayBuffer`, por lo que no requiere cabeceras COOP/COEP ni cambios en Cloudflare Worker y funciona de forma uniforme en iOS Safari, Android Chrome y desktop sin consumir CPU de Cloud Run ni cuota de Gemini durante la partida. Además de jugar y analizar post-partida, respalda el modo **Alerta de riesgo** (evaluación corta local con `MultiPV = 3` exclusiva de `Agente IA + Normal`).
- **Audio minimalista con muestras reales + respaldo sintético:** `client/src/services/chessAudio.ts` precarga en segundo plano (al desbloquear el `AudioContext` en el primer gesto móvil) micro-muestras reales de madera en `client/public/audio/*.mp3` (`move.mp3`, `capture.mp3`, `castle.mp3`, `check.mp3`, `promotion.mp3`, `game-end.mp3`) vía `fetch` + `decodeAudioData` y las reproduce con `AudioBufferSourceNode` (`playbackRate` `0.97–1.03`), conservando la síntesis nativa Web Audio API como respaldo automático si alguna muestra aún no está cargada o no está presente. En paralelo, `client/src/services/matrixAudio.ts` reproduce los efectos de **Memory Matrix** (`multiselect.mp3`, `select.mp3`, `low-time.mp3`, `berserk.mp3`, `error.mp3`, `check.mp3`, `game-end.mp3`) desde la misma carpeta `/audio/` con desbloqueo seguro y manejo silencioso de errores.
- **Módulo Memory Matrix (100 % en cliente):** Juego de memoria visoespacial de 1 jugador (`matrixLevels.ts`, `matrixAudio.ts`, `MatrixBoard.tsx`, `MatrixScreen.tsx`) ejecutado completamente en el navegador sin Socket.io, sin base de datos y sin cambios en `/server`.
- **Posiciones temáticas (Reto corto):** Catálogo estático curado en `client/src/data/themedPositions.ts` con validación estricta en `server/src/data/themedPositions.ts` (`chess.js`), sin base de datos ni persistencia.
- **Navegación modular e intro en cliente (`IntroAnimation.tsx`, `HomeScreen.tsx`):** Pantalla de entrada animada con SVG puro y CSS `@keyframes` (0 dependencias externas, 0 KB extra en Workbox) sobre fondo negro (`#000000`), ejecutada una sola vez por sesión mediante `sessionStorage` (`logonauta_intro_seen`), dando paso al hub de 5 módulos (*Jugar*, *Leer*, *Aprender*, *Crear*, *Enseñar*) antes del flujo de salas.
- **Módulo Sudoku (TypeScript puro, 0 dependencias extra):** Generador y validador determinista de solución única (`client/src/services/sudokuGenerator.ts` y `server/src/sudoku/sudokuGenerator.ts`) en 3 dificultades (*Fácil*, *Medio*, *Difícil*). El Modo Solitario corre 100 % offline en el navegador; el Modo Duelo 1 vs 1 usa Socket.io en RAM sobre `/sudoku/:roomId`.
- **Ruteo:** History API nativa (`/`, `/sala/:roomId` para Ajedrez y `/sudoku/:roomId` para Duelo Sudoku) gestionada en los hooks de cliente (`useChessRoom.ts` y `useSudokuRoom.ts`, sin router externo, preservando el socket vivo durante la transición y reutilizando el fallback SPA con `no-cache, no-store, must-revalidate`).

### Backend (`/server`)
- **Runtime:** Node.js 22 (ESM, `"type": "module"`)
- **Lenguaje:** TypeScript `^5.7.2` (`module: "NodeNext"`, `strict: true`, `sourceMap: false`)
- **HTTP y WebSockets:** Express `^4.21.2`, Socket.io `^4.8.1`
- **Motor de reglas:** `chess.js ^1.1.0` (fuente única de verdad para validación de movimientos, registro efímero de jugadas en RAM y detección de fin de partida)
- **Analizador post-partida:** `server/src/ai/geminiAnalyzer.ts` usando `fetch` nativo de Node 22 contra Gemini REST API (`v1beta/models/{model}:generateContent`) con cabecera `x-goog-api-key` (nunca expuesta al cliente ni en query string), salida JSON estructurada (`responseSchema`) en español y cancelación con `AbortController`
- **Desarrollo:** `tsx ^4.19.2` (solo `devDependencies`, excluido de la imagen final)

---

## 3. Estructura del repositorio

```text
Logonauta/
├── Dockerfile                        # Multi-stage (client-builder -> server-builder -> production)
├── .dockerignore
├── .gitignore
├── README.md
├── AGENTS.md                         # Reglas permanentes para agentes/sesiones futuras
├── docs/                             # Especificaciones técnicas y funcionales (fuente de verdad)
├── client/
│   ├── index.html
│   ├── vite.config.ts                # React + VitePWA (Workbox CacheFirst para /stockfish/*) + proxy dev
│   ├── tailwind.config.ts
│   ├── public/                       # favicon.svg, icon-192.png, icon-512.png, audio/*.mp3, stockfish/* (JS + WASM)
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── types/socket.ts           # Espejo exacto de server/src/types/socket.ts
│       ├── data/
│       │   ├── themedPositions.ts    # Catálogo estático curado de posiciones temáticas (Reto corto)
│       │   └── matrixLevels.ts       # Progresión fija de 12 pasos y generador de patrones (Memory Matrix)
│       ├── services/
│       │   ├── socket.ts             # Cliente Socket.io con reconexión controlada
│       │   ├── chessAudio.ts         # Reproductor Web Audio API (/audio/*.mp3 + respaldo sintético)
│       │   ├── matrixAudio.ts        # Reproductor Web Audio API para Memory Matrix (/audio/*.mp3)
│       │   ├── stockfishEngine.ts    # Wrapper UCI de Web Worker Stockfish WASM (juego, alerta riesgo y análisis)
│       │   └── sudokuGenerator.ts    # Generador/validador Sudoku solución única en TS puro (Solitario offline)
│       ├── hooks/
│       │   ├── useChessRoom.ts       # Estado de sala Ajedrez, Stockfish, Alerta de riesgo, audio y análisis
│       │   └── useSudokuRoom.ts      # Estado de duelo Sudoku (/sudoku/:roomId), gracia 20 s, progreso y revancha
│       └── components/               # IntroAnimation, HomeScreen, NewGameModal, GameScreen, ChessBoard,
│                                     # ChessPieceSvg, AppLogo, InviteModal, PromotionModal, AnalysisModal,
│                                     # SudokuModeModal, SudokuBoard, SudokuScreen, MatrixBoard, MatrixScreen, SystemNotice
└── server/
    ├── package.json
    ├── tsconfig.json
    └── src/
        ├── index.ts                  # Express, Cache-Control, MIME WASM, Socket.io, /health, beacon-exit, SIGTERM
        ├── config.ts                 # Variables de entorno y defaults (incl. Gemini API)
        ├── types/socket.ts           # Contratos tipados de Socket.io (Ajedrez + Sudoku)
        ├── data/themedPositions.ts   # Catálogo curado y validación estricta de FEN inicial (Reto corto)
        ├── sudoku/sudokuGenerator.ts # Generador/validador Sudoku solución única en TS puro (Duelo 1 vs 1)
        ├── utils/logger.ts           # Logger JSON en una línea por stdout (Cloud Logging)
        ├── ai/geminiAnalyzer.ts      # Analizador post-partida con Gemini API (JSON estructurado en español)
        ├── rooms/
        │   ├── roomManager.ts        # Salas Ajedrez en RAM, moves efímeros, timers 30+2 min, gracia 20 s
        │   └── sudokuRoomManager.ts  # Salas Duelo Sudoku en RAM, progreso, validación, revancha, timers 30+2 min y gracia 20 s
        └── socket/
            ├── registerHandlers.ts       # Validación defensiva y wiring Socket.io (Ajedrez + disconnect global)
            └── registerSudokuHandlers.ts # Validación defensiva y wiring Socket.io (Sudoku Duelo 1 vs 1)
```

---

## 4. Despliegue en Google Cloud Run (`southamerica-west1`)

### Construcción de contenedor (`Dockerfile`)
Build multi-stage en 3 etapas sobre `node:22-alpine`:
1. **`client-builder`:** Instala dependencias con `npm ci` y genera `/app/client/dist` (bundles con hash, `index.html`, `sw.js`, `manifest.webmanifest`).
2. **`server-builder`:** Instala dependencias con `npm ci`, compila TypeScript (`dist/` sin `.map`) y ejecuta `npm prune --omit=dev`.
3. **`production`:** Copia únicamente `server/package.json`, `server/node_modules` (producción), `server/dist` y `client/dist`. Corre bajo usuario no privilegiado `USER node` escuchando en `0.0.0.0:8080`.

### Parámetros de despliegue requeridos
```bash
gcloud run deploy logonauta \
  --source . \
  --region southamerica-west1 \
  --allow-unauthenticated \
  --port 8080 \
  --max-instances 1 \
  --timeout 3600 \
  --set-secrets="GEMINI_API_KEY=gemini-api-key:latest" \
  --set-env-vars="GEMINI_MODEL=gemini-2.5-flash,GEMINI_TIMEOUT_MS=20000,MAX_CONCURRENT_ANALYSES=10"
```

> **Secreto de Gemini API:** `GEMINI_API_KEY` debe almacenarse en Google Cloud Secret Manager (`gemini-api-key`) con el rol `roles/secretmanager.secretAccessor` otorgado a la Service Account de Cloud Run. El contenedor realiza egress HTTPS directo hacia `generativelanguage.googleapis.com`; el cliente y el Cloudflare Worker nunca acceden a la llave ni a la API de Gemini.

- **Región:** `southamerica-west1` (Santiago, baja latencia para Cono Sur).
- **`--max-instances 1`:** Obligatorio mientras el estado viva en RAM para garantizar que anfitrión e invitado caigan siempre en la misma instancia.
- **`--timeout 3600`:** Máximo permitido por Cloud Run (60 minutos por conexión WebSocket). Si una partida supera los 60 minutos, Cloud Run cierra la conexión WebSocket y el cliente recupera la sesión de forma transparente mediante la ventana de gracia de 20 s (`room:reconnect`).
- **Red y proxy:** El servidor escucha explícitamente en `0.0.0.0` (`config.host`), desactiva `x-powered-by` y activa `app.set('trust proxy', 1)` para operar detrás de Google Front End y Cloudflare.
- **Apagado limpio (`SIGTERM` / `SIGINT`):** `shutdown()` es idempotente (`isShuttingDown`), emite `room:closed` (`SERVER_SHUTDOWN`) a las salas activas, destruye temporizadores y mapas en RAM, espera 100 ms para vaciar frames WebSocket, ejecuta `io.disconnectSockets(true)`, `io.close()` y `httpServer.closeIdleConnections()`, con salida forzada de respaldo a los 5 s.

---

## 5. Cloudflare Worker (Reverse Proxy)

En producción, un **Cloudflare Worker** actúa como reverse proxy delante de la URL de Cloud Run (`southamerica-west1`) para exponer el dominio público de Logonauta:

- **Enrutamiento transparente:** Reenvía tanto tráfico HTTP (`GET /`, `/sala/:roomId`, `/assets/*`, `/health`, `POST /api/rooms/beacon-exit`) como upgrades WebSocket (`/socket.io/*`) al origen en Cloud Run.
- **Requisitos obligatorios del proxy:**
  - Preservar cabeceras de upgrade WebSocket (`Upgrade`, `Connection`, `Sec-WebSocket-*`).
  - No almacenar en caché de borde rutas dinámicas (`/socket.io/*`, `/health`, `/api/*`) ni los archivos de control de versión de la PWA (`index.html`, `sw.js`, `registerSW.js`, `manifest.webmanifest`), respetando las cabeceras `Cache-Control` emitidas por Express.
  - Permitir el passthrough de `POST /api/rooms/beacon-exit` con `Content-Type: application/json` o `text/plain`.

---

## 6. Políticas de `Cache-Control`

Configuradas en `server/src/index.ts` mediante `setHeaders` de `express.static` y en las rutas dinámicas:

| Recurso / Ruta | Cabecera `Cache-Control` | Motivo |
| :--- | :--- | :--- |
| `index.html` y fallback SPA (`GET *`) | `no-cache, no-store, must-revalidate` | Asegura carga inmediata del nuevo bundle tras cada despliegue. |
| `sw.js`, `registerSW.js`, `manifest.webmanifest` | `no-cache, no-store, must-revalidate` | Evita que el navegador quede atrapado en un Service Worker viejo. |
| `/health` | `no-cache, no-store, must-revalidate` | Lectura siempre en vivo del estado y número de salas activas. |
| `/assets/*` (JS y CSS con hash de Vite) | `public, max-age=31536000, immutable` | Activos inmutables con content-hash; caché agresivo seguro. |
| `/stockfish/*` (worker JS y `.wasm` versionados) | `public, max-age=31536000, immutable` (`Content-Type: application/wasm` en `.wasm`) | Evita redescargar el binario WASM en partidas y análisis posteriores. |
| `/audio/*.mp3` (micro-muestras de madera) | `public, max-age=86400` (`Content-Type: audio/mpeg`; `404` sin caché si falta) | Caché de 24 h para muestras estáticas sin bloquear reemplazos futuros ni caer en fallback SPA. |
| Otros estáticos (`favicon.svg`, `icon-192.png`, `icon-512.png`) | `public, max-age=86400` | Caché moderado de 24 h para iconos. |

---

## 7. Configuración PWA y Service Worker

Definida en `client/vite.config.ts` con `vite-plugin-pwa`:

- **Modo de registro:** `registerType: 'autoUpdate'` (Workbox genera `self.skipWaiting()`, `clientsClaim()` y `cleanupOutdatedCaches()`).
- **Manifiesto:** `name: "Logonauta"`, `short_name: "Logonauta"`, `description: "Ajedrez sin distracciones"`, `display: "standalone"`, `start_url: "/"`, `theme_color: "#000000"`, `background_color: "#000000"`, iconos PNG de `192x192` y `512x512` (`any maskable`) generados desde el isotipo SVG oficial (`#0F172A`, `#0EA5E9`, `#F97316`, `#FFFFFF`), además de `favicon.svg` y `apple-touch-icon` en `client/index.html`. Se mantienen intactas las políticas de `Cache-Control` (`public, max-age=86400` para iconos/favicon y `no-cache, no-store, must-revalidate` para `sw.js`, `manifest.webmanifest` e `index.html`).
- **Exclusión de rutas dinámicas, precaché de micro-muestras y caché lazy de Stockfish WASM:** `workbox.globPatterns: ['**/*.{js,css,html,mp3}']` precachea las micro-muestras de madera de `client/public/audio/*.mp3` presentes en el build, mientras `workbox.navigateFallbackDenylist: [/^\/socket\.io/, /^\/health/, /^\/api\//, /^\/audio\//]` impide servir `index.html` ante rutas dinámicas o archivos de audio ausentes y `workbox.globIgnores: ['stockfish/**']` evita superar el límite de precaché de `2 MiB` sin penalizar la primera carga a jugadores humano vs. humano. Se mantiene `runtimeCaching` con estrategia `CacheFirst` para `/^\/stockfish\//` (`cacheName: 'stockfish-wasm-cache'`). No existe `runtimeCaching` sobre tráfico WebSocket ni API.
- **Actualización segura sin cortar partidas:** En `client/src/hooks/useChessRoom.ts`, al volver la pestaña a primer plano (`visibilitychange` → `visible`) y **solo cuando no hay una partida activa** (`!activeRoomRef.current`), el cliente invoca `navigator.serviceWorker.getRegistration().then(r => r?.update())`. Durante una partida activa nunca se fuerza recarga.

---

## 8. Variables de entorno y observabilidad

### Variables de entorno del servidor (`server/src/config.ts`)

| Variable | Valor por defecto | Descripción |
| :--- | :--- | :--- |
| `PORT` | `8080` | Puerto de escucha HTTP/WS en `0.0.0.0`. |
| `NODE_ENV` | `development` | En `production` desactiva CORS de desarrollo. |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Origen permitido en modo desarrollo. |
| `INACTIVITY_WARNING_MS` | `1800000` (30 min) | Tiempo sin movimientos antes del aviso de cierre. |
| `INACTIVITY_CLOSE_GRACE_MS` | `120000` (2 min) | Margen tras el aviso antes de destruir la sala. |
| `RECONNECT_GRACE_MS` | `20000` (20 s) | Ventana de gracia en RAM para cortes de transporte. |
| `MAX_ACTIVE_ROOMS` | `500` | Límite máximo de salas simultáneas en memoria. |
| `GEMINI_API_KEY` | *(vacío)* | Secreto de Gemini API (solo backend, usado en `game:analyze`). Si está vacío, el análisis usa fallback técnico local o devuelve `AI_UNAVAILABLE`. |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Modelo de Gemini invocado en `v1beta/models/{model}:generateContent`. |
| `GEMINI_TIMEOUT_MS` | `20000` (20 s) | Tiempo máximo para el análisis post-partida con Gemini antes de abortar y aplicar fallback. |
| `MAX_CONCURRENT_ANALYSES` | `10` | Límite máximo de análisis post-partida concurrentes en Gemini API para proteger cuota. |
| `CLIENT_DIST_PATH` | `../../client/dist` | Ruta al build estático del cliente (`/app/client/dist` en Docker). |

### Logs estructurados (`server/src/utils/logger.ts`)
- Salida por `process.stdout` en **una sola línea JSON** por evento, compatible con Google Cloud Logging.
- Campos reservados protegidos contra sobrescritura: `severity` (`INFO` | `WARNING` | `ERROR`), `timestamp` (ISO-8601), `event`, `message` y `memoryUsage` (`rssMb`, `heapUsedMb`, `heapTotalMb`, `externalMb`).
- `uncaughtException`, `unhandledRejection` y el middleware de error de Express se canalizan a `logger.error()`.
