---
title: Third-party keys entered by the administrator, never shipped in an image
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-03
last_updated: 2026-12-03
status: Implemented
services: [api, web, infra]
---

# SPEC: Third-party keys entered by the administrator (`spec.md`)

## Context & Goal

Constitution Article XIII (v1.11.0) forbids any credential inside an image Perceptor builds. Two
features violate it today. `107-opensubtitles-direct` delivers Perceptor's own OpenSubtitles.com
application key, and `130-music-artist-images` delivers its own fanart.tv project key, the same way (and calls
TheAudioDB with its public free key, `123`, held as a constant in the client):
`release.yml` passes each GitHub Actions secret to the `api` build as a BuildKit secret mount, and
`services/api/Dockerfile` copies it to `/app/secrets/<name>` (mode `0444`) inside the image. The
images on GHCR are public, so anyone who pulls `perceptor-api` can read both keys. The OpenSubtitles
key has shipped in every image since `107`. The fanart.tv key has not shipped yet, only because the
`FANART_API_KEY` secret was never set — and `release.yml` refuses to build `api` without it, which
is what currently blocks the music release candidate.

After this change, every third-party key an installation uses is entered by its administrator in
Settings and stored like the other secret Settings. Nothing is baked in, nothing is read from
`/app/secrets`, and no third-party key comes from `.env` either: the administrator chose Settings as
the only source, which also retires the `TMDB_API_KEY` backfill of `movie_db_api_key` and the
installer's question that fills it. The code involved is `api`'s `src/clients/opensubtitles/key.ts`,
`src/clients/fanart/key.ts`, `src/clients/project-key.ts`, `src/subtitle-providers/`, the settings
seed and catalog; `web`'s Settings → Subtítulos and Settings → Música; and, for `infra`,
`services/api/Dockerfile`, `docker-compose.build.yaml`, `docker-compose.dev.yaml`,
`docker-compose.yaml`, `.env.example`, `install.sh` and `.github/workflows/release.yml`.

No pipeline stage changes behaviour once the keys are entered. The "Search catalog" stage (TMDB),
the "Register title" stage (artist images) and the "Notify media server" stage (subtitle search) only
change where their key comes from.

OpenSubtitles.com does need a key: probed on 2026-12-03 without an `Api-Key` header, `POST /login`
and `GET /subtitles` both answer `403 {"message":"You cannot consume this service"}`; only
`GET /infos/formats` answers without one.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (OpenSubtitles key as a Setting)**: The OpenSubtitles API key must be a new secret
      Setting, `opensubtitles_api_key`, entered by an administrator in Settings → Subtítulos, in the
      OpenSubtitles provider's form beside the existing username and password. Like every secret
      Setting it is write-only from `web`: the form shows whether one is stored, never its value, and
      an empty field on save keeps the stored value.
- [ ] **REQ-2 (OpenSubtitles configured)**: The OpenSubtitles provider counts as configured
      (`121` REQ-2, `SubtitleProvider.configured`) only when the API key, the username and the
      password are all stored. `subtitleSearchAvailable` and the provider chain follow from that
      exactly as today; Subdivx is unaffected.
- [ ] **REQ-3 (OpenSubtitles save)**: Saving the OpenSubtitles provider without an API key, neither
      given in the request nor already stored, must be refused with
      `error.subtitleProvider.app_key_missing`, whose user-facing text changes to name the missing
      field rather than "this installation".
- [ ] **REQ-4 (OpenSubtitles removal)**: Removing the OpenSubtitles provider (`removeSubtitleProvider`)
      clears its API key together with its username and password.
- [ ] **REQ-5 (fanart.tv key, one field)**: fanart.tv must be called with the key stored in the
      existing `fanart_client_key` Setting (Settings → Música), sent as fanart.tv's `api_key`
      parameter, with no `client_key` parameter. The field's label and help text in `web` change from
      "personal key, optional" to the one fanart.tv key the installation uses. With the Setting empty,
      fanart.tv is never called and artist images come from TheAudioDB alone (`130` REQ-11's
      no-key behaviour, unchanged). fanart.tv accepts a user's personal key on its own as `api_key`,
      with no project key, so the help text points the administrator to the API key on their own
      fanart.tv profile.
- [ ] **REQ-6 (TMDB key from Settings only)**: `movie_db_api_key` is no longer filled from a
      `TMDB_API_KEY` environment variable on first boot. A fresh installation starts with it empty
      and the administrator enters it in Settings, guided by the existing onboarding (`071`).
      `install.sh` stops asking for it. An existing installation keeps whatever value its Setting
      already holds.
- [ ] **REQ-7 (No key in the image)**: No image Perceptor builds, local or published, may contain an
      OpenSubtitles, fanart.tv or TMDB key: no file under `/app/secrets`, no BuildKit secret mount
      in any Dockerfile, no `secrets:` on the build step in `release.yml`, no build secrets in
      `docker-compose.build.yaml`. `release.yml` no longer requires the two GitHub Actions secrets
      and no longer fails without them.
- [ ] **REQ-8 (No key from the environment)**: `api` reads none of these three keys from its
      environment. `OPENSUBTITLES_API_KEY`, `FANART_API_KEY` and `TMDB_API_KEY` disappear from
      `.env.example`, `docker-compose.yaml` and `docker-compose.dev.yaml`; a value left in an old
      `.env` is ignored.
- [ ] **REQ-9 (TheAudioDB key as a Setting)**: TheAudioDB must be called with the key stored in a
      new secret Setting, `theaudiodb_api_key`, shown in Settings → Música beside the fanart.tv key.
      The production seed creates it with TheAudioDB's public free key, `123`, so a fresh or upgraded
      installation gets artist images from TheAudioDB with no action. An administrator may replace it
      with their own TheAudioDB key. With the Setting empty, TheAudioDB is never called. The seed's
      `123` is the one key value allowed in source, under Article XIII's exception for a key the
      provider itself publishes for every client.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Confidentiality)**: The new `opensubtitles_api_key` Setting is treated like
      `opensubtitles_password` (`121`): outside the settings catalog, so `updateSettings` refuses it
      and the `settings` query never returns it; `subtitleProviders` reports only `appKeySet`. No key
      (OpenSubtitles, fanart.tv, TheAudioDB) is ever logged or carried in an error text, the same
      treatment `107` and `130` NFR-4 give the keys today. `fanart_client_key`, `theaudiodb_api_key`
      and `movie_db_api_key` stay catalog Settings of kind `secret`, which the admin-only `settings`
      query already returns to the administrator's form; that is unchanged.
- [ ] **NFR-2 (Upgrade)**: An installation that upgrades loses the baked-in OpenSubtitles key. Its
      OpenSubtitles provider then reads as not configured until an administrator enters a key; a
      subtitle search with no other configured provider is unavailable, as it is today with no key.
      The release notes must say so. Searches in flight at the upgrade fail with the existing
      provider-unavailable outcome, never hang.
- [ ] **NFR-3 (Rotation)**: The OpenSubtitles key that shipped in every published image since `107`
      must be revoked at OpenSubtitles.com once this change is released. This is an operational step
      for the maintainer, not code, and is not an acceptance criterion of the build.
- [ ] **NFR-4 (Provider policy)**: `107` chose one Perceptor-wide key because asking each user for
      their own key was believed to risk a ban. Article XIII outranks that choice, and the project
      does not investigate OpenSubtitles' policy on it: each administrator creates an API consumer
      on their own OpenSubtitles.com account and enters its key. The help text says where to create
      one, and the release notes carry no further warning.

## GraphQL Contract Delta

```graphql
type SubtitleProvider {
  """OPENSUBTITLES only: true when its API key is stored. Never the value. False for SUBDIVX."""
  appKeySet: Boolean!
}

input SubtitleProviderInput {
  """OPENSUBTITLES only. The API key; null or empty keeps the stored value."""
  appKey: String
}
```

No other type, query or mutation changes. `fanart_client_key` and `movie_db_api_key` are already
Settings read and written through `settings`/`updateSettings`.

| Condition | Error | Message the user sees |
| :-- | :-- | :-- |
| `saveSubtitleProvider` for `OPENSUBTITLES` with no `appKey` given and none stored | `BadRequest`, `error.subtitleProvider.app_key_missing` (existing key, new meaning) | `Falta la clave de API de OpenSubtitles.` |
| `saveSubtitleProvider` for `SUBDIVX` with a non-empty `appKey` | `BadRequest`, `error.subtitleProvider.field_not_allowed` (existing key) | existing text |

`web` handles both on the provider form, showing the message under the form as it already does for
these keys.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `Setting` (seed) | add `opensubtitles_api_key`, kind `secret` | `''` | No: seeded empty by the production seed |
| `Setting` (seed) | `movie_db_api_key` seeded `''`, never from `TMDB_API_KEY` | `''` | No: an existing row keeps its value |
| `Setting` | `fanart_client_key` keeps its name and kind; only its meaning changes (REQ-5) | `''` | No |
| `Setting` (seed) | add `theaudiodb_api_key`, kind `secret` | `'123'` | Yes: the production seed creates the row on an existing installation's next boot, with `123`, so artist images keep coming from TheAudioDB |

No Prisma schema change.

## Acceptance Criteria

- [x] **AC-1**: `grep -rn -- '--mount=type=secret' services/*/Dockerfile` and
      `grep -rn '/app/secrets' services/*/Dockerfile services/*/src` print nothing, and
      `release.yml`'s build step has no `secrets:` input.
- [x] **AC-2**: A `prod` build of `api` with no key anywhere succeeds, and
      `docker run --rm --entrypoint ls perceptor-api:local-prod /app/secrets` fails with "No such file
      or directory".
- [ ] **AC-3**: A release run with neither `OPENSUBTITLES_API_KEY` nor `FANART_API_KEY` set as a
      GitHub Actions secret builds and publishes the `api` image.
- [ ] **AC-4**: Given the OpenSubtitles provider has no API key stored, when an administrator saves it
      in Settings → Subtítulos with username, password and API key, then the provider reads as
      configured, the form shows the key as stored without showing its value, and a manual
      "Buscar subtítulos" on a film reaches OpenSubtitles (`api` log).
- [x] **AC-5** (failure): Given no API key is stored, when an administrator saves the OpenSubtitles
      provider with only username and password, then the save is refused with "Falta la clave de API
      de OpenSubtitles." and nothing is stored.
- [ ] **AC-6**: Given a key in `fanart_client_key`, when a new artist that fanart.tv has a logo for is
      registered, then its `logoUrl` is on fanart.tv's asset host, and the `api` log shows one
      fanart.tv request carrying `api_key` and no `client_key`.
- [x] **AC-7** (failure): Given `fanart_client_key` is empty, when an artist is registered, then no
      request goes to fanart.tv, TheAudioDB is asked, and registration succeeds.
- [ ] **AC-8**: Given a fresh installation whose `.env` still holds `TMDB_API_KEY`,
      `OPENSUBTITLES_API_KEY` and `FANART_API_KEY` values, when `api` boots, then `movie_db_api_key`,
      `opensubtitles_api_key` and `fanart_client_key` are all empty and the home page shows the TMDB
      onboarding.
- [x] **AC-9**: Given an existing installation with a TMDB key stored, when it upgrades to this
      version, then `movie_db_api_key` is unchanged and TMDB search still works.
- [ ] **AC-10**: Running `install.sh` in an empty directory asks no question about a TMDB key, and the
      `.env` it writes has no `TMDB_API_KEY`, `OPENSUBTITLES_API_KEY` or `FANART_API_KEY` line.
- [ ] **AC-11** (failure): Given the OpenSubtitles provider was configured with the baked-in key
      before the upgrade, after the upgrade it reads as not configured, Settings → Subtítulos asks for
      the API key, and a subtitle search started with no other configured provider is refused as
      unavailable rather than failing mid-search.
- [ ] **AC-12**: The `settings` and `subtitleProviders` responses contain no OpenSubtitles key
      value, `updateSettings` with `opensubtitles_api_key` is refused with
      `error.setting.not_editable`, and the `api` log of AC-4 and AC-6 contains no key value.
- [x] **AC-13**: Given an existing installation upgrades, then `theaudiodb_api_key` exists holding
      `123`, Settings → Música shows it as stored, and registering an artist fanart.tv has no entry
      for still gets TheAudioDB's images.
- [x] **AC-14** (failure): Given `theaudiodb_api_key` and `fanart_client_key` are both empty, when an
      artist is registered, then no request goes to either provider, the artist shows the
      placeholder, and registration succeeds.

## Out of Scope

- **`TORRENT_API_KEY`, `INDEXER_API_KEY`, `JWT_SECRET`, `SERVICE_TOKEN`.** These are generated per
  installation by the installers and passed at runtime from `.env`, never baked into an image, and
  are internal to the stack, not third-party keys. Article XIII allows them as they are.
- **Revoking the published OpenSubtitles key.** An operational step at OpenSubtitles.com (NFR-3),
  not something code can do.
- **Rewriting images already on GHCR.** Old tags keep the key until it is revoked; deleting
  published tags would break installations pinned to them.
- **A per-user key.** Keys stay installation-wide and administrator-only, as today.
