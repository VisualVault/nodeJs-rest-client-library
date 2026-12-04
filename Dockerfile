# The VisualVault Node.js script server. Build from the repository root:
#
#   docker build --build-arg BUILD_NUMBER=<tag> --build-arg GIT_SHA=$(git rev-parse HEAD) -t <image>:<tag> .
#
# Debian-based: the Chromium that puppeteer downloads needs glibc.
ARG BASE_IMAGE=node:22.23.5-bookworm-slim
FROM ${BASE_IMAGE}

# tini runs as PID 1: it forwards SIGTERM to the server and reaps the Chromium and LibreOffice
# processes that customer scripts start. fonts-liberation and the lib* packages are the shared
# libraries puppeteer's Chromium needs; libreoffice-writer and -calc provide soffice for libreoffice-convert.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      tini ca-certificates tzdata \
      fonts-liberation libasound2 libatk-bridge2.0-0 libatk1.0-0 libcairo2 libcups2 libdbus-1-3 \
      libdrm2 libexpat1 libfontconfig1 libgbm1 libglib2.0-0 libgtk-3-0 libnspr4 libnss3 \
      libpango-1.0-0 libpangocairo-1.0-0 libx11-6 libx11-xcb1 libxcb1 libxcomposite1 libxcursor1 \
      libxdamage1 libxext6 libxfixes3 libxi6 libxkbcommon0 libxrandr2 libxrender1 libxss1 libxtst6 \
      libreoffice-writer libreoffice-calc \
 && rm -rf /var/lib/apt/lists/*

# The working directory must be the repository root: testScheduledScripts loads scripts from process.cwd().
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# Fails the build unless the context is the repository root: a wrong context still copies without
# error, and the image fails only at `docker run`.
RUN test -f lib/VVRestApi/VVRestApiNodeJs/app.js || { \
      echo "ERROR: build from the repository root."; \
      exit 1; \
    }

# The server writes each posted script here. Mount a writable volume on it when the root file
# system is read-only.
RUN mkdir -p lib/VVRestApi/VVRestApiNodeJs/files && chown node:node lib/VVRestApi/VVRestApiNodeJs/files

# GET /hc reports `build` as BuildNumber.
ARG BUILD_NUMBER=unknown
ENV build=${BUILD_NUMBER}

ARG GIT_SHA=unknown
LABEL org.opencontainers.image.title="vv-node-script-server"
LABEL org.opencontainers.image.description="The VisualVault Node.js script server."
LABEL org.opencontainers.image.version="${BUILD_NUMBER}"
LABEL org.opencontainers.image.revision="${GIT_SHA}"

ENV NODE_ENV=production
ENV PORT=8080
ENV LOG_TO_FILE=false
EXPOSE 8080

USER node

ENTRYPOINT ["tini", "--"]
CMD ["node", "lib/VVRestApi/VVRestApiNodeJs/app.js"]
