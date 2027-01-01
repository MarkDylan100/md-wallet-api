# syntax=docker/dockerfile:1
# md-wallet-api: production image. Configure everything through environment variables (see
# .env.example); no .env file is baked into the image. Pending SQL migrations run on start
# unless RUN_MIGRATIONS=false.

FROM node:22-bookworm-slim AS build
WORKDIR /app
# Toolchain for native modules, in case one needs building
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Compile the app, plus the command-line scripts (tsconfig.scripts.json): the migration runner
# and the project command, which you run from the Dokploy terminal
RUN npm run build \
 && npx tsc -p tsconfig.scripts.json \
 && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    PORT=3000 \
    RUN_MIGRATIONS=true
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/build ./build
# The scripts go to build-scripts/ and the src modules they import to src/ (compiled JS only),
# so their relative paths (../migrations, ../src/...) resolve as they do in the repo
COPY --from=build --chown=node:node /app/build-scripts/scripts ./build-scripts
COPY --from=build --chown=node:node /app/build-scripts/src ./src
COPY --from=build --chown=node:node /app/scripts/alias.js ./scripts/alias.js
COPY --from=build --chown=node:node /app/migrations ./migrations
COPY --from=build --chown=node:node /app/docs ./docs
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(()=>process.exit(0),()=>process.exit(1))"
CMD ["sh", "-c", "if [ \"$RUN_MIGRATIONS\" != \"false\" ]; then node build-scripts/migrate.js || exit 1; fi; exec node -r ./scripts/alias.js build/index.js"]
