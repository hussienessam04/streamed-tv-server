# Dockerfile — uses Playwright's official image (Chromium + system libs pre-installed).
# Build:   docker build -t streamed-tv-server .
# Run:     docker run -p 8080:8080 -e SMTP_USER=... -e SMTP_PASS=... streamed-tv-server
FROM mcr.microsoft.com/playwright:v1.49.0-jammy

WORKDIR /app

# ponytail: base image already has Chromium + all system libs (libnss3, libatk, etc.).
# We just install our Node deps on top.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Install tini for clean signal handling + wget + ca-certificates.
RUN apt-get update && apt-get install -y --no-install-recommends tini wget ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY lib ./lib
COPY tests ./tests

EXPOSE 8080

ENV NODE_ENV=production
ENV PORT=8080

# Single-port HTTP server: /health, /extract, /email-status, /send-logs.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "tests/server.mjs"]


# docker build -t streamed-tv-server .
# docker run --rm -p 8080:8080 streamed-tv-server
# curl localhost:8080/health
# curl "localhost:8080/extract?source=echo&id=wimbledon-championships-2026-roland-2026&n=1"