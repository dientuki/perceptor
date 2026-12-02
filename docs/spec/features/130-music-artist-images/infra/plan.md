---
title: Music artist images — infra slice
service: infra
last_updated: 2026-12-01
status: Implemented
---

# PLAN: Music artist images — `infra` (`infra/plan.md`)

## Scope

`infra` gets Perceptor's fanart.tv project key (spec REQ-11, NFR-6) to where `api` reads it. This
is a second instance of exactly what `107` built for the OpenSubtitles key
(`docs/spec/features/107-opensubtitles-direct/infra/plan.md`):

- **Development:** `FANART_API_KEY` from the checkout's `.env`, passed to `api` by the dev overlay.
- **Release:** the repository's `FANART_API_KEY` GitHub Actions secret, written into the published
  `api` image as `/app/secrets/fanart_api_key` (`0444`) through a BuildKit secret mount, on the
  `api` leg only. The release fails when the secret is empty.
- **Local `prod` build:** the same build secret, fed from `.env` when present. A build without it
  still succeeds.

`infra` does not read the key at runtime or touch `services/api/src/`, and does not change
`install.sh` (an end user never sets this key). Writes are confined to `services/api/Dockerfile`,
`.github/workflows/release.yml`, `docker-compose.dev.yaml`, `docker-compose.build.yaml`,
`.env.example` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/Dockerfile` | Modified | `prod` stage: a second secret mount, `id=fanart_api_key`, writing `/app/secrets/fanart_api_key` (`0444`) when present |
| `.github/workflows/release.yml` | Modified | a "Require the fanart.tv key" step beside the OpenSubtitles one; the `api` leg's `secrets:` input carries both secrets |
| `docker-compose.dev.yaml` | Modified | `api.environment`: `FANART_API_KEY=${FANART_API_KEY:-}` |
| `docker-compose.build.yaml` | Modified | `api.build.secrets` gains `fanart_api_key`, plus its top-level `secrets:` entry |
| `.env.example` | Modified | a commented `# FANART_API_KEY=` beside the OpenSubtitles one |

## Existing code to reuse

Everything `107` put in place. Follow each site's existing OpenSubtitles lines exactly:

- `services/api/Dockerfile` lines 66–72: the `RUN --mount=type=secret` block. Either extend it to
  write both files or add a twin block. Extending one `RUN` keeps one layer. Neither may use
  `required=true`.
- `release.yml`'s "Require the OpenSubtitles key" step and the
  `format('opensubtitles_api_key={0}', …)` expression. BuildKit's `secrets:` input takes one
  `id=value` per line, so the expression becomes a two-line value on the `api` leg and stays `''`
  on the others.
- `docker-compose.build.yaml`'s `opensubtitles_api_key` secret, and whatever `bin/build`/`bin/prod`
  do to export it from `.env` (if `107` needed the export path, add the second variable there, read
  by name, never `source`d).
- `.env.example`'s OpenSubtitles comment: copy its wording. Development only, and published images
  carry the maintainer's key.

## Steps

1. Dockerfile secret mount for `fanart_api_key`.
2. `release.yml`: the guard step (`matrix.service == 'api' && github.repository ==
   'dientuki/perceptor'`) and the two-secret `secrets:` input. Never echo either value.
3. `docker-compose.dev.yaml` environment line.
4. `docker-compose.build.yaml` secret, plus the `bin/` export if `107` needed one.
5. `.env.example` entry, with no value.

## Contract obligations

Frozen in `../plan.md` § Contract Freeze, owed to `api`:

- the env name is `FANART_API_KEY`, passed by `docker-compose.dev.yaml` only;
- the file is `/app/secrets/fanart_api_key`, holding the key only, mode `0444`;
- the BuildKit secret id is `fanart_api_key`, and the GitHub Actions secret is `FANART_API_KEY`.

The secret does not exist yet. Report that the maintainer must create it before the next release,
since the guard will otherwise fail the `api` leg by design.

There is no GraphQL surface in this slice.

## Tests

There is no test runner here. The silent failures are checked by running:

- **Both keys reach a local prod image:** with both in `.env`, `bin/build prod api`, then
  `docker run --rm --entrypoint sh perceptor-api:local-prod -c 'stat -c %a
  /app/secrets/fanart_api_key /app/secrets/opensubtitles_api_key'` prints `444` twice.
- **No leak into metadata:** `docker history --no-trunc` / `docker inspect` of that image do not
  contain the value. Grep with the value read from `.env`, never typed.
- **A build without the key succeeds** and has no `/app/secrets/fanart_api_key`. The OpenSubtitles
  file is unaffected.
- **Only the `api` leg gets secrets:** re-read the workflow for any other `secrets:` input.

## Done when

```bash
docker compose -f docker-compose.yaml -f docker-compose.build.yaml config >/dev/null
docker compose -f docker-compose.yaml -f docker-compose.build.yaml -f docker-compose.dev.yaml config | grep -c FANART_API_KEY   # ≥ 1
bin/build prod api      # with the key: file present, mode 444; without: succeeds, no file
bin/dev -d && bin/cli api sh -c 'test -n "$FANART_API_KEY"'
```
