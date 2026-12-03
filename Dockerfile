FROM node:22-bookworm-slim AS build-base
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY client/package.json ./client/
COPY server/package.json ./server/

FROM build-base AS build
RUN npm ci
COPY tsconfig.base.json ./
COPY client/ ./client/
COPY server/ ./server/
RUN npm run build

FROM build-base AS production-dependencies
RUN npm ci --omit=dev --workspace=server --include-workspace-root=false

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=5000 \
    DATA_DIR=/app/data
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=production-dependencies /app/server ./server
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/client/dist ./client/dist
RUN mkdir -p /app/data && chown node:node /app/data && chmod 0770 /app/data
USER node
EXPOSE 5000
VOLUME ["/app/data"]
CMD ["node", "server/dist/index.js"]
