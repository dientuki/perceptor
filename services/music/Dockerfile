# ==========================================
# 0. YT-DLP: the pinned yt-dlp musl build (this stage is never published)
# ==========================================
# The onedir zip, not the onefile executable: onefile unpacks its bundled libraries into /tmp on
# every run and loads them from there, which fails on the noexec tmpfs compose mounts at /tmp.
# The executable is renamed to /opt/yt-dlp/yt-dlp; PyInstaller finds _internal/ beside it.
FROM node:26.13.1-alpine AS ytdlp
RUN apk add --no-cache curl unzip
ARG TARGETARCH
ARG YTDLP_VERSION=2026.11.23
ARG YTDLP_SHA256_AMD64=49d1bcbf58082b069225699fad480e85491ff85bb1cc63116f953eba21b890e3
ARG YTDLP_SHA256_ARM64=2c27b37e6ccc6b827c135ba18410094711ab7a5a66ada6efd55f37c3b8f9c35a
RUN case "${TARGETARCH}" in \
      amd64) ASSET=yt-dlp_musllinux; SHA256="${YTDLP_SHA256_AMD64}" ;; \
      arm64) ASSET=yt-dlp_musllinux_aarch64; SHA256="${YTDLP_SHA256_ARM64}" ;; \
      *) echo "Unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
    esac && \
    curl -fsSL -o /yt-dlp.zip \
      "https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/${ASSET}.zip" && \
    echo "${SHA256}  /yt-dlp.zip" | sha256sum -c - && \
    mkdir -p /out && \
    unzip -q /yt-dlp.zip -d /out && \
    mv "/out/${ASSET}" /out/yt-dlp && \
    chmod 0755 /out/yt-dlp

# ==========================================
# 1. BASE: shared environment (Alpine + Node + yt-dlp, deliberately no FFmpeg)
# ==========================================
FROM node:26.13.1-alpine AS base
# Spec 126, REQ-5: no ffmpeg and no ffprobe, so the image cannot convert audio.
# node stays on PATH: yt-dlp runs with --js-runtimes node.
COPY --from=ytdlp /out/ /opt/yt-dlp/
# Spec 123, REQ-4: the release this image was built as; a source build reads dev.
ARG PERCEPTOR_VERSION=dev
ENV PERCEPTOR_VERSION=$PERCEPTOR_VERSION
WORKDIR /app

# ==========================================
# 2. DEV: local development stage
# ==========================================
FROM base AS dev
ENV NODE_ENV=development
# See the matching comment in services/api/Dockerfile: a safety net for when
# /app has no docker-compose.dev.yaml bind mount over it.
RUN chown node:node /app
CMD ["sh", "-c", "if [ ! -d node_modules ]; then npm install; fi && npm run dev"]

# ==========================================
# 3. BUILDER: compiles TypeScript to dist/ (this stage is never published)
# ==========================================
FROM base AS builder
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# ==========================================
# 4. PROD: final production image
# ==========================================
FROM base AS prod
ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 musicjs

COPY package*.json ./

RUN npm ci --omit=dev

COPY --from=builder --chown=musicjs:nodejs /app/dist ./dist

USER musicjs

CMD ["node", "dist/index.js"]
