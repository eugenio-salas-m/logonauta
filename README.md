# Logonauta

Ajedrez minimalista en tiempo real sin distracciones, construido en TypeScript con `/client` (React + Vite + Tailwind CSS + `vite-plugin-pwa` + `chess.js`) y `/server` (Node.js + Express + Socket.io + `chess.js`).

## Reglas del MVP

- Estado de partidas exclusivamente en memoria RAM del servidor (sin base de datos ni autenticación).
- Sin historial de jugadas, sin sugerencias visuales de movimientos y sin chat (solo avisos del sistema).
- Pantalla inicial con un único botón **«Jugar»** que crea la sala y muestra un modal con el enlace de invitación.
- Máximo 2 jugadores por sala (anfitrión con blancas e invitado con negras); cualquier tercero es rechazado.
- Desconexión del anfitrión destruye la sala y termina la partida para el invitado.
- Desconexión del invitado libera su lugar manteniendo el tablero intacto para que otra persona con el enlace continúe.
- Botón **«Invitar IA»** junto a **«Enlace»** (solo anfitrión en espera) con 3 niveles (*Fácil*, *Medio*, *Difícil*) ejecutados en el navegador mediante **Stockfish WASM** (Web Worker single-threaded lite).
- Botón **«Analizar partida»** al finalizar: Stockfish detecta los 3–5 momentos críticos en cliente y Gemini API (`game:analyze`) genera un diagnóstico estructurado en español.
- Drag & Drop táctil con Pointer Events (`touch-action: none` y pieza fantasma desplazada sobre el dedo) manteniendo toque-a-toque como respaldo, más animación de ~1 s para las jugadas del oponente.
- Botón **«Terminar juego»** (con confirmación rápida) para el anfitrión y **«Salir de la partida»** (libera el lugar manteniendo el tablero) para el invitado.
- Reconexión controlada con ventana de gracia de 20 s ante microcortes móviles o corte de 60 min de Cloud Run, con cierre inmediato ante cierre explícito de pestaña.
- Enlaces a partidas cerradas o inexistentes redirigen automáticamente a la pantalla de inicio.
- Temporizador de inactividad en servidor: aviso a los 30 minutos sin movimientos y cierre automático 2 minutos después si no hay jugadas.
- Logs estructurados en JSON por `stdout` compatibles con Google Cloud Logging (creación/cierre de salas y uso de memoria del proceso).

## Desarrollo local

Instala dependencias en ambos paquetes:

```bash
cd server && npm install
cd ../client && npm install
```

Ejecuta el servidor (puerto `8080`) y el cliente (puerto `5173` con proxy a `/socket.io` y `/health`):

```bash
# Terminal 1
cd server && npm run dev

# Terminal 2
cd client && npm run dev
```

### Variables de entorno del servidor (opcionales)

- `PORT` (por defecto `8080`)
- `CLIENT_ORIGIN` (por defecto `http://localhost:5173`, usado solo fuera de producción)
- `INACTIVITY_WARNING_MS` (por defecto `1800000`, 30 minutos)
- `INACTIVITY_CLOSE_GRACE_MS` (por defecto `120000`, 2 minutos)
- `RECONNECT_GRACE_MS` (por defecto `20000`, 20 segundos)
- `MAX_ACTIVE_ROOMS` (por defecto `500`)
- `GEMINI_API_KEY` (secreto de Gemini API, solo en backend para `game:analyze`)
- `GEMINI_MODEL` (por defecto `gemini-2.5-flash`)
- `GEMINI_TIMEOUT_MS` (por defecto `20000`, 20 segundos)
- `MAX_CONCURRENT_ANALYSES` (por defecto `10`)

## Despliegue en Google Cloud Run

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

> **Importante:** Dado que el estado de las partidas vive en memoria RAM del servidor, `--max-instances 1` garantiza que el anfitrión y el invitado siempre se conecten a la misma instancia, y `--timeout 3600` permite mantener conexiones WebSocket activas durante toda la partida.
