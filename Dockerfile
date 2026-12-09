# TailGuard server deploy (any Docker host: Render/Railway/Fly/VPS).
# Zero npm dependencies — the image is just Node + source.
#
# SECURITY: never bake .env or the devnet keypair into the image
# (.dockerignore excludes both). Pass the CoinGecko key as a runtime
# secret/env var, mount a volume for data/ (SQLite + devnet keypair),
# and ALWAYS run the public web process with TAILGUARD_READ_ONLY=1.
# The agent (quota + signing) runs as a separate scheduled process.
FROM node:24-alpine
WORKDIR /app
COPY package.json tsconfig.json ./
COPY apps ./apps
COPY packages ./packages
COPY deploy ./deploy
RUN mkdir -p data && chown -R node:node /app
USER node
ENV HOST=0.0.0.0 PORT=4173 TAILGUARD_READ_ONLY=1
EXPOSE 4173
VOLUME ["/app/data"]
# Public read-only dashboard. Run the agent separately, e.g.:
#   docker run --env-file .env -v tailguard-data:/app/data <image> \
#     node apps/agent/src/index.ts --watch --interval-min 15
CMD ["node", "apps/web/src/server.ts"]
