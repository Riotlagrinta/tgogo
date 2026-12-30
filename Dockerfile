# syntax=docker/dockerfile:1.7

# ==============================================================================
# Stage 1 : Build du frontend React + Three.js + Vite
# ==============================================================================
FROM node:24-alpine AS web-builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY index.html vite.config.ts tsconfig.json ./
COPY public ./public
COPY src ./src

RUN npm run build

# ==============================================================================
# Stage 2 : Build de l'API Node.js 24 + TypeScript (node:sqlite natif)
# ==============================================================================
FROM node:24-alpine AS api-builder

WORKDIR /app/server

COPY server/package*.json ./
RUN npm ci

COPY server/tsconfig.json ./
COPY server/src ./src

RUN npm run build && npm prune --omit=dev

# ==============================================================================
# Stage 3 : Runtime API léger & non-root
# ==============================================================================
FROM node:24-alpine AS api

WORKDIR /app/server

RUN mkdir -p /data && chown -R node:node /data /app

COPY --from=api-builder --chown=node:node /app/server/package*.json ./
COPY --from=api-builder --chown=node:node /app/server/node_modules ./node_modules
COPY --from=api-builder --chown=node:node /app/server/dist ./dist

USER node

ENV NODE_ENV=production \
    PORT=8228 \
    DB_PATH=/data/tgogo.db

EXPOSE 8228

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8228/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "dist/index.js"]

# ==============================================================================
# Stage 4 : Serveur web Caddy 2.9 (fichiers statiques + reverse proxy /api/*)
# ==============================================================================
FROM caddy:2.9-alpine AS web

COPY --from=web-builder /app/dist /srv/tgogo
COPY Caddyfile /etc/caddy/Caddyfile

EXPOSE 8228
