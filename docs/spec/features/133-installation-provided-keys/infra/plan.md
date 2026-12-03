---
title: Third-party keys entered by the administrator — infra slice
service: infra
last_updated: 2026-12-03
status: Implemented
---

# PLAN: Third-party keys entered by the administrator — `infra` (`infra/plan.md`)

## Scope

`infra` removes every path by which a third-party key reaches an image or a container: the
Dockerfile's secret mounts and `/app/secrets`, the build secrets in `docker-compose.build.yaml`,
the three variables in `docker-compose.yaml`/`docker-compose.dev.yaml`/`.env.example`, the TMDB
question in `install.sh`, and the two guards plus the `secrets:` input in `release.yml`.

Not this slice: how `api` reads the keys (`api`), the Settings screens (`web`), docs outside the
files listed here (`[docs]`). Internal stack secrets (`TORRENT_API_KEY`, `INDEXER_API_KEY`,
`JWT_SECRET`, `SERVICE_TOKEN`) are out of scope and untouched.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/Dockerfile` | Modified | Remove the `RUN --mount=type=secret,… mkdir -p /app/secrets …` block and its comment |
| `docker-compose.build.yaml` | Modified | Remove `secrets:` under `api`'s build and the top-level `secrets:` with its comment |
| `docker-compose.dev.yaml` | Modified | Remove `OPENSUBTITLES_API_KEY`/`FANART_API_KEY` from `api`'s environment |
| `docker-compose.yaml` | Modified | Remove `TMDB_API_KEY` from `api`'s environment |
| `.env.example` | Modified | Remove `TMDB_API_KEY` and the two commented key blocks |
| `install.sh` | Modified | Remove the TMDB question and the `TMDB_API_KEY` mentions in its comments; the question count in its own text, if any, follows |
| `.github/workflows/release.yml` | Modified | Remove "Require the OpenSubtitles key", "Require the fanart.tv key", and the `secrets:` input (with its comment) of the build step |

## Existing code to reuse

Nothing new is added; this slice only deletes. Keep the `PERCEPTOR_VERSION` build-arg line in
`release.yml` untouched (Article XIII allows it).

## Steps

1. `services/api/Dockerfile`.
2. `docker-compose.build.yaml`, `docker-compose.dev.yaml`, `docker-compose.yaml`.
3. `.env.example`, `install.sh`.
4. `release.yml`.

## Contract obligations

None: no GraphQL surface. The obligation is Article XIII's Check, which this slice makes pass.

## Tests

No unit can fail silently here; the checks below are the test. `bash -n install.sh` guards the
installer edit.

## Done when

```bash
grep -rn -- '--mount=type=secret' services/*/Dockerfile
grep -rn '/app/secrets' services/*/Dockerfile
grep -n 'secrets:' docker-compose.build.yaml
grep -rn 'OPENSUBTITLES_API_KEY\|FANART_API_KEY\|TMDB_API_KEY' docker-compose*.yaml .env.example install.sh .github/workflows/release.yml
bash -n install.sh
bin/build prod api
docker run --rm --entrypoint ls perceptor-api:local-prod /app/secrets
```

Every `grep` prints nothing, `bash -n` is clean, the build succeeds with no key in the environment,
and the `docker run` fails with "No such file or directory".
