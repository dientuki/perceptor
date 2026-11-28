---
title: Music acquisition from YouTube Music — infra slice
service: infra
last_updated: 2026-11-28
status: Implemented
---

# PLAN: Music acquisition from YouTube Music — `infra` (`infra/plan.md`)

## Scope

`infra` wires the new `music` service into the stack as the sixth published image. That covers:
- the runtime compose file, and the build and dev overlays;
- the `bin/` wrappers that list or dispatch services;
- the release workflow's two matrices;
- the two repo-wide gates (`bin/comments`, `bin/audit`).

It writes `services/music/Dockerfile` and `.dockerignore`, since `services/*/Dockerfile` is
`infra`'s territory. It does not write the service's `package.json` or source: the `music` slice
ships those. It adds no Traefik route, no published port and no new
`.env` variable: `music` needs only names `worker` already uses.

Writes are confined to `infra`'s territory (`.claude/agents/infra.md`). **This plan grants one
addition for this feature:** the `ALL_SERVICES` constant in `tools/comments/check.mjs` and
`tools/audit/check.mjs`. It is a one-line list each, and `bin/comments`/`bin/audit` are `infra`'s
wrappers over those files.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/music/Dockerfile` | New | `base`/`dev`/`builder`/`prod` (see Steps) |
| `services/music/.dockerignore` | New | Copy of `worker`'s, plus `fixtures/` |
| `docker-compose.yaml` | Modified | New `music` service (see Steps) |
| `docker-compose.build.yaml` | Modified | `music` build section, `image: perceptor-music:local-${BUILD_TARGET:-dev}` |
| `docker-compose.dev.yaml` | Modified | `./services/music:/app` bind mount, `NODE_ENV`, `MUSIC_YOUTUBE_STUB=${MUSIC_YOUTUBE_STUB:-}` (dev-only, AC-9) |
| `bin/dev`, `bin/prod` | Modified | `music` in `SERVICES` |
| `bin/build` | Modified | `music` in `BUILDABLE` and the usage line ("all six") |
| `bin/npm` | Modified | `music` in the service `case` |
| `bin/install` | Modified | `music` in the `up -d --wait` list |
| `bin/stop` | Check only | Detects other installs by `perceptor-net`, so no change unless it names services |
| `install.sh` | Check only | It pulls whatever compose lists, so no change unless a service list appears. Add `music` to the `SERVICE_TOKEN` restart line beside `torrent worker` |
| `.github/workflows/release.yml` | Modified | `music` in both `matrix.service` lists, `target: prod`, `PERCEPTOR_VERSION` build-arg like `worker` |
| `tools/comments/check.mjs`, `tools/audit/check.mjs` | Modified (granted above) | `music` in `ALL_SERVICES` |
| `bin/comments`, `bin/audit` | Modified | The header comment's service list |

## Existing code to reuse

- The `worker` block in `docker-compose.yaml` is the template for `music`:
  - `user: "${PUID}:${PGID}"` plus `group_add: ${MEDIA_GID}`;
  - `restart: unless-stopped`;
  - `deploy: replicas: 1`, with the same "this declares, the lease enforces" note;
  - `depends_on` on `redis` and `api`, both `service_healthy`;
  - `perceptor-net`;
  - `REDIS_HOST`, `REDIS_PORT`, `INTERNAL_GRAPHQL_URL`, `SERVICE_TOKEN`.
- The `worker` entries in `docker-compose.build.yaml` and `docker-compose.dev.yaml`.
- `release.yml`'s `worker` leg: the `build-args` expression for `PERCEPTOR_VERSION`, and the
  digest artifact name, which already carries the service name. The `merge` job needs only the
  matrix entry.

## Steps

1. **Dockerfile**, once the `music` slice's scaffold task (`package.json`, a booting
   `src/index.ts`) has landed. Shape it on `services/worker/Dockerfile`'s four stages:
   - **Dockerfile `base` stage:** `node:26.13.1-alpine`. **No `ffmpeg` and no `ffprobe`** (spec
     REQ-5). The image must not be able to convert audio.
   - **yt-dlp, preferred form:** the official `yt-dlp_musllinux` / `yt-dlp_musllinux_aarch64`
     executable for `TARGETARCH`, downloaded with an `ARG YTDLP_VERSION` and a per-arch
     `ARG YTDLP_SHA256_*`, checked with `sha256sum -c` (the `worker` whisper stage's pattern) into
     `/opt/yt-dlp/yt-dlp`.
   - **yt-dlp, fallback:** if the release does not publish both musl builds, use
     `apk add python3 py3-pip` and `pip install --no-cache-dir --break-system-packages
     "yt-dlp[default]==${YTDLP_VERSION}"`. Record which form was used in `services/music/CLAUDE.md`.
   - **Image metadata:** `ARG PERCEPTOR_VERSION=dev` as in `worker`. `prod` runs as a non-root
     user.
   - **The yt-dlp form used** is reported back, so the `music` agent can point its one constant at
     it and record it in `services/music/CLAUDE.md`.
2. **`docker-compose.yaml`:** add the `music` service shaped like `worker`, with these
   differences:
   - only the **downloads** volume (`${HOST_DOWNLOADS_DIR}:${CONTAINER_DOWNLOADS_DIR}`). Never the
     destinations root: Article XII is unaffected and the mount makes that physical;
   - no `ENCODE_*` variables;
   - `stop_grace_period: 30s`, enough to kill yt-dlp and remove its `.part`;
   - a `tmpfs: /tmp` mount, so the cookies file (REQ-14) never touches a disk or survives a
     restart.
3. **Build overlay and dev overlay** entries.
4. **`bin/` lists**: `bin/dev`, `bin/prod`, `bin/build`, `bin/npm`, `bin/install`. Then read
   `bin/stop` and `install.sh` and change them only if they name services.
5. **`release.yml`**: add `music` to both matrices and to the `include` list with `target: prod`.
   Extend the `build-args` condition to `worker || music`.
6. **Gates**: `ALL_SERVICES` in both `tools/*/check.mjs` files, and the wrapper headers.

## Contract obligations

None at the GraphQL level. The operational contract this slice owes `music`:

- `INTERNAL_GRAPHQL_URL=http://api:${API_PORT}/graphql`, `SERVICE_TOKEN`, `REDIS_HOST`,
  `REDIS_PORT`;
- the downloads root mounted at `CONTAINER_DOWNLOADS_DIR`, writable by `PUID:PGID` plus
  `MEDIA_GID`;
- exactly one replica declared;
- `PERCEPTOR_VERSION` at build time in the release.

## Tests

None owed. Nothing here can fail silently that `docker compose config`, `bin/build` and a booting
container do not show. A missing matrix entry fails AC-17 visibly, since the image does not exist.
The one silent risk in the release (a digest under the wrong service name) is already defended by
the artifact name carrying the service.

## Done when

```bash
docker compose -f docker-compose.yaml -f docker-compose.build.yaml config --services
bin/build prod music
bin/dev -d
docker compose ps music
bin/npm music test
bin/comments
bin/audit
```

- `config --services` lists `music`.
- `bin/build prod music` succeeds.
- `docker compose ps music` shows `music` running.
- `bin/npm music test` reaches the `music` container.
- `bin/comments` and `bin/audit` include `music` in their output.
- `docker compose exec music sh -c 'ls /media 2>/dev/null; echo $CONTAINER_DESTINATIONS_DIR'`
  shows no destinations mount.
