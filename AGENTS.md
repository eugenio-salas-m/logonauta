# AGENTS.md — Reglas Permanentes del Repositorio Logonauta

Este archivo define las normas obligatorias que todo agente o colaborador debe seguir en futuras sesiones sobre este repositorio.

---

## 1. Lectura obligatoria antes de programar

Antes de diseñar, proponer o modificar cualquier archivo de código en `client/`, `server/` o `Dockerfile`, **lee siempre la documentación vigente en `docs/`**:

1. `docs/01-arquitectura.md` — Stack, Cloud Run (`southamerica-west1`), Cloudflare Worker, `Cache-Control` y PWA.
2. `docs/02-reglas-negocio.md` — Reglas del MVP, ciclo de vida en RAM, roles, ventana de gracia de 20 s, `beacon-exit` y temporizador 30 + 2 min.
3. `docs/03-protocolo-ws.md` — Eventos Socket.io, payloads, códigos de error y endpoints HTTP.
4. `docs/04-changelog-adr.md` — Decisiones de arquitectura vigentes (ADRs) y changelog técnico.

La carpeta `docs/` es la fuente de verdad funcional y técnica del proyecto. No asumas comportamientos sin contrastarlos con `docs/` y el código actual.

---

## Flujo de trabajo para cada nueva funcionalidad

Sigue estrictamente este ciclo para cualquier nueva funcionalidad, ajuste de reglas o cambio técnico:

1. **Plan / Spec primero en `docs/` (antes de editar código):**
   - Lee `docs/01-arquitectura.md`, `docs/02-reglas-negocio.md`, `docs/03-protocolo-ws.md` y `docs/04-changelog-adr.md`.
   - Propón el cambio indicando qué archivos de `docs/` y de código se verán afectados, nuevos eventos/payloads (si los hay) y riesgos sobre los invariantes del sistema.
2. **Aprobación explícita antes de cambiar reglas de negocio o arquitectura:**
   - **Nunca modifiques reglas de negocio, contratos de Socket.io ni decisiones de arquitectura sin aprobación explícita del usuario.**
   - Una vez aprobado el plan, actualiza la especificación en `docs/` (incluyendo un nuevo ADR si aplica) antes o en paralelo al inicio de la implementación.
3. **Implementación y actualización sincronizada:**
   - Implementa el código respetando exactamente lo acordado en `docs/`.
   - Mantén sincronizados en el mismo turno/commit: `docs/*`, `server/src/types/socket.ts`, `client/src/types/socket.ts` y la entrada correspondiente en `docs/04-changelog-adr.md`.
4. **Chequeo obligatorio de invariantes del sistema:**
   - **Cloud Run (`southamerica-west1`):** Contenedor único escuchando en `0.0.0.0:PORT` (`8080`), `--max-instances 1`, `--timeout 3600`, `trust proxy`, sin `devDependencies` ni `.js.map` en producción y apagado limpio en `SIGTERM` (`SERVER_SHUTDOWN` + vaciado de sockets).
   - **Estado en RAM y timers:** Sin base de datos ni autenticación; tope `MAX_ACTIVE_ROOMS` activo y limpieza garantizada de todos los timers (`warningTimer`, `closeTimer`, `hostDisconnectTimer`, `guestDisconnectTimer`) en `clearTimers(room)` y `destroyAllRooms()`.
   - **Logs JSON (GCP Cloud Logging):** Toda salida del backend pasa por `server/src/utils/logger.ts` en una sola línea JSON por `stdout` con `severity` en mayúsculas (`INFO` | `WARNING` | `ERROR`) y `memoryUsage` en MB.
   - **Políticas `Cache-Control` y PWA:** `index.html`, `sw.js`, `registerSW.js`, `manifest.webmanifest`, `/health`, `/socket.io/*` y `/api/*` siempre con `no-cache, no-store, must-revalidate` y excluidos de caché del SW; solo `/assets/*` con `max-age=31536000, immutable`.
   - **Ventana de gracia de 20 s y `beacon-exit`:** Conservar la reconexión controlada (`RECONNECT_GRACE_MS = 20000` ms + `room:reconnect` con tokens efímeros verificados en tiempo constante) para microcortes móviles y corte de 60 min de Cloud Run, junto al cierre inmediato por `pagehide` → `POST /api/rooms/beacon-exit`.
5. **Verificación final antes de entregar:**
   - Ejecutar `npm --prefix server run build` y `npm --prefix client run build` con 0 errores y validar los flujos críticos afectados.

---

## 2. Sincronización obligatoria de `docs/` en cada cambio

Todo cambio que altere el comportamiento del sistema **debe actualizar la documentación en el mismo turno/commit**:

- Si cambias infraestructura, despliegue, cachés HTTP, PWA o variables de entorno → actualiza `docs/01-arquitectura.md`.
- Si cambias reglas de salas, roles, timers, reconexión o flujo de UI → actualiza `docs/02-reglas-negocio.md`.
- Si agregas, renombras o modificas eventos Socket.io, payloads, errores o endpoints HTTP → actualiza `docs/03-protocolo-ws.md` **y mantén sincronizados `server/src/types/socket.ts` y `client/src/types/socket.ts`**.
- Si tomas una nueva decisión técnica o entregas una mejora relevante → agrega el ADR y/o entrada de changelog correspondiente en `docs/04-changelog-adr.md`.

---

## 3. Restricciones no negociables del MVP (salvo aprobación explícita del usuario)

- **Ajedrez sin distracciones:** No agregar base de datos, autenticación, chat, historial de jugadas ni sugerencias visuales de movimientos legales en el tablero.
- **Límite y roles:** Máximo 2 jugadores por sala. Solo el anfitrión destruye la sala (`game:end`); el invitado únicamente libera su asiento (`room:leave`) conservando el tablero.
- **Cero fugas de memoria/timers:** Toda nueva referencia de `setTimeout`/`setInterval` en `RoomManager` debe limpiarse dentro de `clearTimers(room)` y `destroyAllRooms()`.
- **Caché segura para PWA y tiempo real:** Nunca cachear `index.html`, `sw.js`, `registerSW.js`, `manifest.webmanifest`, `/health`, `/socket.io/*` ni `/api/*`.
- **Logging compatible con GCP:** Toda salida de log del servidor debe pasar por `server/src/utils/logger.ts` (una sola línea JSON en `stdout` con `severity` en mayúsculas e información de memoria). Nunca usar `console.log`/`console.error` sueltos en el backend.
- **Seguridad defensiva:** Validar todos los payloads entrantes de Socket.io y HTTP antes de acceder a sus propiedades para evitar excepciones no capturadas en el proceso Node.js.

---

## 4. Verificación obligatoria antes de finalizar cambios de código

Siempre que se modifique código de aplicación:
1. Ejecutar `npm --prefix server run build` y confirmar 0 errores de TypeScript.
2. Ejecutar `npm --prefix client run build` y confirmar 0 errores de TypeScript/Vite/PWA.
3. Verificar que las reglas críticas (salas, reconexión, `Cache-Control`, logs JSON y cierre limpio) sigan funcionando sin regresiones.
