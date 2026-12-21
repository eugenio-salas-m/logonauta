# syntax=docker/dockerfile:1

# --- Stage 1: Build React + Vite + PWA client ---
FROM node:22-alpine AS client-builder
WORKDIR /app/client

COPY client/package.json client/package-lock.json* ./
RUN npm ci

COPY client/ ./
RUN npm run build

# --- Stage 2: Build TypeScript Express + Socket.io server ---
FROM node:22-alpine AS server-builder
WORKDIR /app/server

COPY server/package.json server/package-lock.json* ./
RUN npm ci

COPY server/ ./
RUN npm run build && npm prune --omit=dev

# --- Stage 3: Minimal production runtime for Google Cloud Run ---
FROM node:22-alpine AS production
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080
ENV CLIENT_DIST_PATH=/app/client/dist

COPY --from=server-builder --chown=node:node /app/server/package.json ./server/package.json
COPY --from=server-builder --chown=node:node /app/server/node_modules ./server/node_modules
COPY --from=server-builder --chown=node:node /app/server/dist ./server/dist
COPY --from=client-builder --chown=node:node /app/client/dist ./client/dist

USER node
EXPOSE 8080

CMD ["node", "server/dist/index.js"]
