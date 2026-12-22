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
- **Decisión:** Implementar `ChessBoard.tsx` y `ChessPieceSvg.tsx` directamente en React + Tailwind + SVG (clic y arrastrar/soltar), usando `chess.js` en cliente únicamente para renderizar el `FEN` y detectar intentos geométricos de coronación.
- **Consecuencias:** Cero conflictos de peerDependencies con React 19, bundle liviano y control estricto de la regla de cero distracciones.

---

## Changelog técnico

### v1.1.0 — Endurecimiento pre-despliegue a Google Cloud Run
- **Caché y PWA (P0):** Políticas diferenciadas de `Cache-Control` en `server/src/index.ts`, exclusión `/^\/api\//` en Workbox y comprobación de actualización del SW solo fuera de partida.
- **Resiliencia móvil y tope de 60 min (P0):** Ventana de gracia de 20 s (`RECONNECT_GRACE_MS`) con `room:reconnect` y tokens efímeros, `POST /api/rooms/beacon-exit` en `pagehide`, reconexión controlada en `socket.io-client` y soporte `navigator.share()` en `InviteModal.tsx`.
- **Estabilidad y memoria (P1):** Validación defensiva de payloads en `game:move` (`INVALID_PAYLOAD`), propagación de `previousDisconnect` al cambiar de sala en `joinRoom()` y apagado `SIGTERM` idempotente con aviso `SERVER_SHUTDOWN` y cierre limpio de sockets/keep-alive.
- **Negocio, seguridad y observabilidad (P2/P3):** Botón «Salir de la partida» (`room:leave`) para el invitado, confirmación rápida en 2 pasos (4 s) para ambos roles, `0.0.0.0` + `trust proxy`, límite `MAX_ACTIVE_ROOMS`, handlers globales de error a `logger.error()`, protección de campos reservados en `logger.ts`, eliminación de `cors` en producción y `sourceMap: false`.

### v1.0.0 — MVP inicial
- Implementación full-stack TypeScript (`/client` React + Vite + Tailwind + PWA + `chess.js`, `/server` Node + Express + Socket.io + `chess.js`).
- Salas efímeras en RAM para máximo 2 jugadores, pantalla inicial minimalista con botón «Jugar», modal de invitación, tablero sin sugerencias/historial/chat, temporizador de inactividad 30 + 2 min, logs JSON en `stdout` y `Dockerfile` multi-stage.
