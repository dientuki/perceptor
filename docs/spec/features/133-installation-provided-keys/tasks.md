---
title: Third-party keys entered by the administrator — Tasks
last_updated: 2026-12-03
status: Done
---

# TASKS: Third-party keys entered by the administrator (`tasks.md`)

Derived from `spec.md` (0.1.0), `plan.md`, `api/plan.md`, `web/plan.md` and `infra/plan.md`.
`worker` and `music` have no task: neither reads a third-party key.

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[infra]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

## Tasks

### Group 1 — contract

- [x] **T001** `[docs]` Copy `spec.md` § GraphQL Contract Delta into
      `docs/spec/graphql-contract.md`'s subtitle-provider section:
      - `SubtitleProvider.appKeySet: Boolean!` (false for `SUBDIVX`);
      - `SubtitleProviderInput.appKey: String` (null or `""` keeps the stored key);
      - the error rows reworded: `app_key_missing` means the administrator entered no key, and
        `field_not_allowed` covers an `appKey` sent for `SUBDIVX`;
      - `opensubtitles_api_key` outside the catalog, so `updateSettings` answers `not_editable`.

      *Done when:* `grep -c "appKeySet\|appKey: String" docs/spec/graphql-contract.md` counts both,
      the `app_key_missing` row no longer mentions the image, and the section names spec `133`.

### Group 2 — `api`

- [x] **T002** `[api]` Registry and provider service (`api/plan.md` steps 1–2):
      - `registry.ts`: `appKey: 'opensubtitles_api_key'` in `PROVIDER_SETTING_KEYS.OPENSUBTITLES`;
        `isConfigured`, `configuredKinds` and `anyProviderConfigured` drop `appKeyPresent` and read
        the key from the map; every caller updated;
      - `SubtitleProvidersService.save` takes `appKey`, in this order: `field_not_allowed` for
        `SUBDIVX`, then `app_key_missing` when neither given nor stored, then the existing
        `incomplete`; empty keeps the stored key; `remove` clears it; `read` fills `appKeySet`;
      - entity and DTO fields with the spec's descriptions;
      - tests: registry (three keys present/absent) and service (the five cases in
        `api/plan.md` § Tests).

      *Done when:* `bin/npm api test -- subtitle-providers` passes, and
      `grep -rn appKeyPresent services/api/src` prints nothing. → T001
- [x] **T003** `[api]` `OpenSubtitlesClient` and the search driver (`api/plan.md` steps 3–4):
      - `requireKey()` async, reading `opensubtitles_api_key` from the same `getMap()` as
        `credentials()`; an empty key raises `unauthorized` without a request;
      - the `subtitle-search.driver.ts` boot warning reads the registry, wording "no OpenSubtitles
        API key in Settings";
      - delete `clients/opensubtitles/key.ts`, `key.spec.ts`, `clients/project-key.ts`,
        `project-key.spec.ts`;
      - tests: `Api-Key` header is the Setting's value; empty Setting → no request; a changed key
        logs in again.

      *Done when:* `bin/npm api test -- opensubtitles subtitle-search` passes, and
      `grep -rn "project-key\|app/secrets\|OPENSUBTITLES_API_KEY" services/api/src` prints nothing.
      → T002
- [x] **T004** `[api] [P]` Artist image clients and catalog (`api/plan.md` steps 5–6):
      - `FanartClient`: one key, `fanart_client_key`, sent as `api_key`, no `client_key`; empty →
        `none` with no request; delete `clients/fanart/key.ts`;
      - `TheAudioDbClient`: inject `SettingsService`, key from `theaudiodb_api_key`, empty → `none`
        with no request; remove `THEAUDIODB_FREE_KEY`;
      - `settings.catalog.ts`: `theaudiodb_api_key: { kind: 'secret' }`;
      - tests: fanart URL carries `api_key=<setting>` and no `client_key`; TheAudioDB path uses
        the Setting; both empty → no request.

      *Done when:* `bin/npm api test -- fanart theaudiodb` passes, and
      `grep -rn "FANART_API_KEY\|THEAUDIODB_FREE_KEY\|fanart/key" services/api/src` prints nothing.
- [x] **T005** `[api]` Seed, message and schema (`api/plan.md` steps 7–8):
      - `prisma/seeds/settings.ts`: `opensubtitles_api_key: ''`; `theaudiodb_api_key: '123'` with
        `backfillEmpty: false`; `movie_db_api_key: ''` with no `process.env.TMDB_API_KEY` read;
      - `messages.en.ts`: `app_key_missing` → "The OpenSubtitles API key is missing.";
      - `production-seed.spec.ts`: drop the `TMDB_API_KEY` backfill cases; add `theaudiodb_api_key`
        created as `123`, an emptied row staying empty on a second run, and `movie_db_api_key`
        empty with `TMDB_API_KEY` set;
      - regenerate `src/schema.gql` by a dev boot.

      *Done when:* `bin/npm api test -- production-seed` passes, the `grep` in `api/plan.md`
      § Done when prints nothing, and `git diff services/api/src/schema.gql` shows exactly the two
      fields of the spec delta. → T003, T004
- [x] **T006** `[api]` Slice gate and `services/api/CLAUDE.md` (`api/plan.md` step 9): update the
      `clients/fanart`, `clients/theaudiodb`, `subtitle-search/` and `subtitle-providers` entries
      (remove "the application key is never a Setting").

      *Done when:* `bin/cli api npx --no tsc --noEmit`, `bin/npm api test`, `bin/npm api run lint`
      and `bin/comments api` are clean. → T005

### Group 3 — consumers and build

Both depend on the `api` slice gate: `web` consumes the produced contract, and `infra` must not
remove the key file before `api` stops reading it (`plan.md` § Risks).

- [x] **T007** `[web] [P]` Settings screens (`web/plan.md` steps 1–5):
      - types and actions: `appKeySet` selected, `appKey` sent;
      - `SubtitleProviderModal`: password-type API key field for OpenSubtitles only, empty keeps the
        stored key, "stored" hint when `appKeySet`; `SubtitleProviderRow` only if it lists stored
        credentials;
      - `MusicArtworkPanel`: fanart.tv relabelled as the one key; new `theaudiodb_api_key` field
        with hint and link; wired through `SettingsForm` (and `actions/settings.ts` if it lists
        keys);
      - `messages/{en,es}.json`: labels and hints; `app_key_missing` → "Falta la clave de API de
        OpenSubtitles." / "The OpenSubtitles API key is missing.";
      - `services/web/CLAUDE.md`: the two Settings panels.

      *Done when:* `bin/cli web npx --no tsc --noEmit` and `bin/comments web` are clean,
      `bin/npm web run lint` adds no error in a touched file, and on the dev stack the
      OpenSubtitles modal shows the API key field and the Música tab shows both keys. → T006
- [x] **T008** `[infra] [P]` Remove every build and runtime key path (`infra/plan.md` steps 1–4):
      - `services/api/Dockerfile`: the `RUN --mount=type=secret … /app/secrets` block;
      - `docker-compose.build.yaml`: `api`'s build `secrets:` and the top-level `secrets:`;
      - `docker-compose.dev.yaml`: `OPENSUBTITLES_API_KEY`/`FANART_API_KEY`;
      - `docker-compose.yaml`: `TMDB_API_KEY`;
      - `.env.example`: the three variables;
      - `install.sh`: the TMDB question and its mentions;
      - `release.yml`: the two "Require the … key" steps and the build step's `secrets:` input,
        keeping the `PERCEPTOR_VERSION` build-arg.

      *Done when:* every `grep` in `infra/plan.md` § Done when prints nothing, `bash -n install.sh`
      is clean, `bin/build prod api` succeeds with no key in the environment, and
      `docker run --rm --entrypoint ls perceptor-api:local-prod /app/secrets` fails with
      "No such file or directory". → T006

### Group 4 — verification and docs

- [x] **T009** `[docs]` Update the docs outside the services:
      - root `CLAUDE.md`: the `OPENSUBTITLES_API_KEY`, `FANART_API_KEY` and `TMDB_API_KEY`
        Environment bullets replaced by one bullet naming the Settings, Article XIII and spec `133`;
        the pipeline table's `107`/`130` mentions of a project key;
      - `.claude/agents/infra.md` and `.claude/agents/api.md` wherever they describe the key files;
      - `.claude/commands/constitution.md`: "nine articles" → the current count;
      - the upgrade notes of NFR-2 (re-enter the OpenSubtitles key, rotate the published key, NFR-3)
        in the release notes draft or `docs/spec/history.md` entry.

      *Done when:* `grep -rn "OPENSUBTITLES_API_KEY\|FANART_API_KEY\|TMDB_API_KEY\|/app/secrets" CLAUDE.md .claude/`
      prints only lines that describe their removal. → T007, T008
- [x] **T010** `[docs]` Manual pass on the dev stack, `plan.md` § Verification steps 1–6, after
      recreating `api` with the three variables removed from `.env`: covers AC-4 to AC-10, AC-12
      to AC-14. AC-1 and AC-2 come from T008's gate. AC-3 and AC-11 stay open with the blocker
      "next RC" named in `pending-acs.md`. → T009
- [x] **T011** `[docs]` Walk the acceptance criteria in `spec.md`, tick each verified box, append
      the `docs/spec/history.md` entry, set `status: Implemented` on `spec.md`, `plan.md` and every
      `<svc>/plan.md`, and run `/pending-acs`. → T010

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
