---
title: Music artist images — Tasks
last_updated: 2026-12-12
status: Done
---

# TASKS: Music artist images (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[infra]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation and the live pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[worker]` or `[music]` task. No queue, payload or encode changes. Images are looked
up by `api` and hotlinked by the browser.

Names that cross slices without being in the SDL live in `plan.md` § Contract Freeze, which every
agent reads:

- `FANART_API_KEY`, `fanart_api_key` and `/app/secrets/fanart_api_key`;
- the two allowed image hosts;
- `logoUrl` / `thumbUrl` are never `""`;
- `imagesCheckedAt` stays internal.

The `api` tasks after T003 mostly run in series because they share `music.module.ts` and the
`testing/` fakes. T005 and T006 are the exception: they are independent clients. The `web` tasks
run in series because they share `src/types/music.ts`, `src/actions/` and `messages/{en,es}.json`.

## Tasks

### Group 0 — contract reference

- [x] **T001** `[docs]` Add a `## 130 — Music artist images` section to
      `docs/spec/graphql-contract.md`, in the style of the `128`/`129` sections. It covers:
      - `MusicArtist.logoUrl` / `thumbUrl`: nullable, never `""`, and `web`'s fallback order
        (card: thumb → logo → placeholder; page: logo → thumb → name);
      - the `fanart_client_key` Setting (kind `secret`);
      - the `refresh_artist_images` task id and its two schedule keys;
      - the fact that the delta adds no new error.

      *Done when:* `grep -n "## 130" docs/spec/graphql-contract.md` finds the section, and it names
      both fields, the Setting and the task id.

### Group 1 — `api` and `infra`

- [x] **T002** `[api]` Confirm the external facts (`api/plan.md` step 1). From inside the `api`
      container, with keys read from `.env` and never echoed, make one `curl` to fanart.tv
      `v3/music/<Radiohead mbid>`, one for an unknown MBID, and one TheAudioDB `artist-mb.php`
      call. Record in the report:
      - the asset host of fanart.tv's image URLs;
      - TheAudioDB's working free key and its image host;
      - the shape of `likes`;
      - the no-match body of each service.

      *Done when:* the report states the two hosts and the free key. If either host differs from
      `assets.fanart.tv` / `r2.theaudiodb.com`, the task lands in **Blocked**, not worked around.
- [x] **T003** `[api]` Schema, migration, seed and catalog (`api/plan.md` step 2).
      - Add `MusicArtist.logoUrl`, `thumbUrl` and `imagesCheckedAt`.
      - Create the migration `music_artist_images`.
      - Seed `fanart_client_key` (`''`), `schedule_refresh_artist_images_enabled` (`'false'`) and
        `schedule_refresh_artist_images_cron` (`'0 7 * * *'`).
      - Add the matching `settings.catalog.ts` entries, with `fanart_client_key` as `secret`.
      - Extend the music Prisma fake.

      *Done when:* `bin/cli api npx prisma migrate status` is up to date,
      `bin/mysql -e 'describe music_artists'` lists the three columns as nullable, and
      `bin/mysql -e "select \`key\` from settings where \`key\` like '%artist_images%' or \`key\` = 'fanart_client_key'"`
      returns three rows.
- [x] **T004** `[api]` Shared project key loader (`api/plan.md` step 3).
      - Create `src/clients/project-key.ts`, lifted from `clients/opensubtitles/key.ts`, which now
        delegates to it.
      - Add `src/clients/fanart/key.ts` (`fanartApiKey()`: `FANART_API_KEY`, then
        `/app/secrets/fanart_api_key`).
      - Add `project-key.spec.ts`.

      *Done when:* `bin/npm api run test -- project-key opensubtitles/key` is green, and
      `openSubtitlesApiKey()`'s existing cases pass unchanged.
- [x] **T005** `[api] [P]` fanart.tv client (`api/plan.md` steps 4–5).
      - `src/clients/artist-image-host.ts`, with the hosts confirmed in T002.
      - `fanart/select.ts` (REQ-3).
      - `fanart/client.ts`: the `found`/`none`/`failed` outcome, and `client_key` only when set.
      - `select.spec.ts` and `client.spec.ts`, including **a failed outcome's reason never contains
        the key**.

      *Done when:* `bin/npm api run test -- clients/fanart` is green, with every case listed under
      `api/plan.md` § Tests present. → T002, T004
- [x] **T006** `[api] [P]` TheAudioDB client (`api/plan.md` step 6).
      - `theaudiodb/client.ts`: the same outcome type, `artists: null` → `none`, empty strings
        treated as absent, and a ≥ 2 s minimum interval between request starts with an overridable
        `sleep()`.
      - `client.spec.ts`.

      *Done when:* `bin/npm api run test -- clients/theaudiodb` is green, including the interval
      case. → T002
- [x] **T007** `[api]` `ArtistImagesService` and its two automatic triggers (`api/plan.md` steps
      7–8 and 10).
      - `lookup` with the serial, de-duplicating queue.
      - The merge and the never-clear write.
      - Stamping `imagesCheckedAt` only on all-definitive answers (NFR-3).
      - The REQ-13 check on each run.
      - `backfill()` from `OnApplicationBootstrap`, fire-and-forget.
      - The `ensureArtist()` created-branch hook in `music-registration.service.ts`, and none on
        the P2002 branch.
      - TheAudioDB 401 logged once per run.
      - Wire into `music.module.ts`.
      - Specs: `artist-images.service.spec.ts`, plus the registration cases.

      *Done when:* `bin/npm api run test -- artist-images music-registration` is green with every
      case in `api/plan.md` § Tests (TheAudioDB skipped when fanart.tv found both, failed + found
      stores but does not stamp, none + none stamps, a re-check never nulls, music off calls
      nothing, one lookup per created artist and none on the raced branch). → T003, T005, T006
- [x] **T008** `[api]` `refresh_artist_images` scheduled task.
      - `scheduler/tasks/refresh-artist-images.task.ts` → `recheckDue()`, with the selection: never
        checked, or ≥ 30 days old and missing a kind.
      - The registry entry (`defaultCron: '0 7 * * *'`, no `mediaType`) and its provider.
      - Throw only when every lookup of the run failed.

      *Done when:* `bin/npm api run test -- artist-images refresh-artist-images` is green, including
      the 31-day/10-day/complete selection case. `bin/cli api npx --no tsc --noEmit` reports 0
      errors. → T007
- [x] **T009** `[api]` GraphQL fields (`api/plan.md` step 9).
      - `MusicArtist` entity `logoUrl` / `thumbUrl` (nullable `String`, the spec's descriptions).
      - `toMusicArtist` mapping.
      - Regenerate `schema.gql`.

      *Done when:* `git diff services/api/src/schema.gql` shows exactly the two fields added to
      `type MusicArtist`. `bin/npm api run test` is fully green, and `bin/comments api` is clean.
      → T003
- [x] **T010** `[infra] [P]` fanart.tv project key delivery (`infra/plan.md` steps 1–5).
      - The Dockerfile `fanart_api_key` secret mount (`0444`, not `required`).
      - `release.yml`: the guard step and a two-secret `secrets:` input on the `api` leg only.
      - `docker-compose.dev.yaml`: `FANART_API_KEY`.
      - `docker-compose.build.yaml`: the secret, plus the `bin/` export if `107` uses one.
      - `.env.example`: a commented entry.

      *Done when:* everything in `infra/plan.md` § Done when passes.
      - Both compose `config` checks pass.
      - `bin/build prod api` with the key in `.env` gives `/app/secrets/fanart_api_key` at mode
        `444`, and without it succeeds with no file.
      - `bin/cli api sh -c 'test -n "$FANART_API_KEY"'` exits 0 in dev.
      - The report reminds the maintainer to create the `FANART_API_KEY` GitHub secret.

      No dependency: it only shares frozen names with T004.

### Group 2 — `web`

Everything here consumes the contract that T008 and T009 produce.

- [x] **T011** `[web]` Image hosts and data (`web/plan.md` steps 1–2).
      - `next.config.ts` `remotePatterns` for the two hosts confirmed in T002.
      - `src/lib/artist-image.ts` (`allowedArtistImage`, candidate orderings).
      - `logoUrl` / `thumbUrl` on the library-page artist type and the artist type, not the
        search-result summary.
      - Select them in `MUSIC_LIBRARY_PAGE_QUERY` and the `MusicArtist` query in
        `src/actions/music.ts`.

      *Done when:* `bin/cli web npx --no tsc --noEmit` reports 0 errors, and a library-page
      request in the dev stack returns both fields (null or a URL) without a GraphQL error.
      → T002, T009
- [x] **T012** `[web]` Rendering (`web/plan.md` steps 3–4).
      - `MusicCover` accepts ordered candidates, a placeholder icon and a fit. Album callers are
        unchanged.
      - `ArtistCard` shows thumb → logo → `MicVocal`, and `MusicLibrary` passes the URLs.
      - The artist page header shows the logo with the name kept as the `h1`'s text; no logo → the
        thumb beside the name; neither → today's header.

      *Done when:* in the dev stack:
      - an artist with both images shows the photo on its card and the logo on its page;
      - an artist with none shows the microphone and the plain name;
      - an album card still shows its cover;
      - `bin/npm web run lint` and `bin/comments web` are clean.

      → T011
- [x] **T013** `[web]` Settings (`web/plan.md` steps 5–6).
      - `MusicArtworkPanel` with the `fanart_client_key` password input, rendered in the `music`
        panel block.
      - `fanart_client_key` in `CLEARABLE_KEYS`, and `schedule_refresh_artist_images_enabled` in
        the boolean keys.
      - `en`/`es` copy for the panel and the `refresh_artist_images` task label and description
        (`es` Rioplatense).

      *Done when:*
      - Settings → Música shows the field. Saving a value and then clearing it leaves
        `bin/mysql -e "select value = '' from settings where \`key\`='fanart_client_key'"` at `1`.
      - The scheduling panel lists "Refresh artist images" / its Spanish label with a working
        toggle.
      - `bin/cli web npx --no tsc --noEmit` reports 0 errors.

      → T008, T012

### Group 3 — verification and docs

- [x] **T014** `[docs]` Update the affected `CLAUDE.md` files.
      - The root pipeline table's **Register title in DB** row and **Search catalog** row get a
        "Since `130`" sentence: artist logo/thumb from fanart.tv → TheAudioDB, stored as URLs,
        looked up at registration/boot/opt-in monthly re-check. Add `130` to their spec columns.
      - The **Environment** section gets a `FANART_API_KEY` bullet beside `OPENSUBTITLES_API_KEY`.
      - `services/api/CLAUDE.md`: the two clients, `project-key.ts`, `ArtistImagesService`, and the
        task.
      - `services/web/CLAUDE.md`: `MusicCover`'s candidate list and the artwork panel.

      *Done when:* `grep -c "130" CLAUDE.md` increased, and both service files mention
      `ArtistImagesService` / `MusicCover`'s candidates respectively. → T008, T010, T013
- [x] **T015** `[docs]` Live manual pass: `plan.md` § Verification items 1–9, against the dev
      stack with `FANART_API_KEY` set.

      *Done when:* each of AC-1 to AC-12 is either ticked with what was observed, or left unticked
      with its blocker named for `pending-acs`. AC-14 is ticked from T005–T008's green suites.
      → T009, T010, T013
- [x] **T016** `[docs]` AC-13 on the first release candidate after the `FANART_API_KEY` GitHub
      secret exists. Run `docker run --rm --entrypoint sh ghcr.io/dientuki/perceptor-api:<rc> -c
      'stat -c %a /app/secrets/fanart_api_key'`, which must print `444`. Review the guard step's
      condition. The empty-secret failure is not exercised by deleting the real secret.

      *Done when:* AC-13 is ticked, or it is recorded as pending in `docs/spec/pending-acs.md` with
      the blocker "needs the `FANART_API_KEY` secret and an RC". → T010
- [x] **T017** `[docs]` Close the feature.
      - Walk `spec.md`'s acceptance criteria, ticking those that T015/T016 proved.
      - Set `status: Implemented` on `spec.md`, `plan.md` and every `<svc>/plan.md`, and `Done`
        here.
      - Append a `docs/spec/history.md` entry (test counts, migration, contract diff).
      - Run `/pending-acs`.

      *Done when:* `grep -rn "^status:" docs/spec/features/130-music-artist-images/` shows
      `Implemented` on `spec.md` and all four plan files, and `bin/pending-acs --check` exits 0.
      → T014, T015, T016

## Findings

- **T002, 2026-12-01.** Both hosts confirmed as frozen: fanart.tv images on `assets.fanart.tv`,
  TheAudioDB on `r2.theaudiodb.com` with free key `123`. `likes` is a string. fanart.tv answers an
  MBID it has no entry for (or a malformed one) with **200 `{}`** (`[]` for the all-zero UUID), not
  404; an invalid key is 401 `{"error":"invalid API key"}`. TheAudioDB no-match is 200
  `{"artists":null}`. So the fanart client treats 404 **and** a 200 with none of the three image
  arrays as `none`. Not a contract change; spec AC-4's "(404)" reads as "no entry".

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |


## Amendment 0.2.0 — search results

- [x] **T018** `[api]` Per `api/plan.md` § Amendment 0.2.0: the two fields on
      `MusicArtistSearchResult`, `ArtistImagesService.lookupCatalog`, the Redis cache and its TTLs,
      the search wiring, tests. *Done when:* `bin/npm api run test` green with the new cases,
      typecheck 0 errors, `bin/comments api` PASS, `schema.gql` differs only by the two fields.
- [x] **T019** `[web]` Per `web/plan.md` § Amendment 0.2.0. *Done when:* typecheck 0 errors,
      `bin/comments web` PASS, and the artist search card uses the stored/cached image. → T018
- [x] **T020** `[docs]` Live pass of AC-15 to AC-17, tick AC-15 to AC-18 proved, update the root
      and service `CLAUDE.md` sentences (search result images), `history.md`, `/pending-acs`, and
      flip `status` back to `Implemented`/`Done`. → T018, T019

## Amendment 0.3.0 — the artist's name is always visible

`web` only; no `api`, `infra`, contract or migration task (`plan.md` § Amendment 0.3.0).
`api/plan.md` and `infra/plan.md` stay `Implemented`.

- [x] **T021** `[web]` Per `web/plan.md` § Amendment 0.3.0: in `ArtistHeader.tsx`'s logo branch,
      replace the `sr-only` `h2` with a visible `h2` (`HEADING_CLASS`) below the logo, keep
      `alt={name}`, update the locator. *Done when:* `bin/cli web npx --no tsc --noEmit` 0 errors,
      `bin/npm web run lint` clean, `bin/comments web` PASS, and `grep -n "sr-only"
      services/web/src/components/music/ArtistHeader.tsx` prints nothing.
- [x] **T022** `[docs]` `services/web/CLAUDE.md` line ~817: the `ArtistHeader` sentence no longer
      says `sr-only`; it reads "logo with the name as a visible heading below it → thumb beside the
      name → name only". The root `CLAUDE.md` needs no change (no stage or contract moved).
      *Done when:* `grep -n "sr-only heading" services/web/CLAUDE.md` prints nothing. → T021
- [x] **T023** `[docs]` Live pass and close: AC-19 (LukHash, Dance With the Dead, a thumb-only
      artist; accessibility tree shows one heading with the name) and AC-20 (set one artist's
      `logoUrl` to a 404 URL on `assets.fanart.tv` with `bin/mysql`, reload, then restore it). Ask
      the user about the logo's `alt` (name vs `""`, `plan.md` § Amendment 0.3.0 risk) at this
      pass. Tick AC-19/AC-20, append a `docs/spec/history.md` entry, run `/pending-acs`, flip
      `spec.md`, `plan.md`, `web/plan.md` to `Implemented` and this file to `Done`. *Done when:*
      `grep -rn "^status:" docs/spec/features/130-music-artist-images/` shows `Implemented` on the
      spec and every plan, `Done` here, and `bin/pending-acs --check` exits 0. → T021, T022
