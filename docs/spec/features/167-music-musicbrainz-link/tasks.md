---
title: Music Album MusicBrainz Link — Tasks
last_updated: 2026-12-14
status: In Progress
---

# TASKS: Music Album MusicBrainz Link (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

`api` produces the argument and the four error keys `web` consumes (`plan.md` § Order of Work), so
Group 2 waits for T003. Outside the dev stack, `api`'s typecheck and tests run from a throwaway
`node:24-alpine` container as uid 1000 with `services/api` bind-mounted.

## Tasks

### Group 1 — `api`: parser, search branch, contract

- [x] **T001** `[api]` Add `MUSIC_MUSICBRAINZ_LINK_INVALID`, `_NOT_FOUND`, `_NO_MATCH` and `_TAKEN`
      to `src/i18n/error-keys.ts`, with English text in `src/i18n/messages.en.ts`. Write the pure
      parser `src/music/catalog/musicbrainz-link.ts`, reusing `isMbid` from
      `clients/musicbrainz/client.ts`, and its suite `musicbrainz-link.spec.ts` (`api/plan.md`
      steps 1–2; spec REQ-2).
      *Done when:* `musicbrainz-link.spec.ts` passes. It covers both kinds, `http`/`https`, `www.`,
      a trailing segment, a query, a fragment and surrounding whitespace, `null` for `""`/`"  "`,
      and refusal of a bare MBID, a Spotify URL, `/artist/<mbid>`, a malformed MBID and another
      host. Each refusal case fails when its rule is removed, and `tsc --noEmit` passes.
- [x] **T002** `[api]` In `src/music/music-enrichment.service.ts`, extend
      `reenrich`/`reenrichClaimed` with the optional parsed link (`api/plan.md` step 4). With no
      link, the path is unchanged. With a link, after the existing guards:
      - resolve the group (a release through `release()`), where a not-found is `_not_found`;
      - check the group is not taken: another album's `mbid`, or another album's MusicBrainz
        `MusicAlbumAlias`, never the album itself;
      - run `findMusicBrainz` with that group, handing over the resolved group so it is not looked
        up twice;
      - with no release found, throw `_no_match` **before** `replaceMatch` (`appleFailed` keeps
        `catalog_source_unavailable`);
      - a unique violation from `replaceMatch` is `_taken`, never retried with `null`;
      - skip `catalogLinks.linkMatchedRelease`.

      Add the cases listed in `api/plan.md` § Tests to `music-enrichment.service.spec.ts`. → T001
      *Done when:*
      - the new cases pass: no fit keeps the stored match, taken by `mbid` and by alias, the album's
        own group not taken, a unique violation is `_taken`, the artist is not linked, a release
        link resolves to its group, an unknown MBID is `_not_found`, and a link runs no search;
      - each new case fails when its rule is removed;
      - every existing `148`/`150` case in the suite passes unchanged;
      - `tsc --noEmit` passes.
- [x] **T003** `[api]` Thread the argument through:
      - `MusicLibraryService.reenrichAlbum(albumId, userId, musicBrainzUrl?)` parses **before**
        `ownedAlbum`, then passes the link to `enrichment.reenrich`;
      - `music.resolver.ts`'s `reenrichMusicAlbum` gains
        `@Args('musicBrainzUrl', { type: () => String, nullable: true })` and the delta's
        description.

      Boot the dev stack (or the throwaway container) so `src/schema.gql` regenerates (`api/plan.md`
      steps 3, 5, 6). → T002
      *Done when:*
      - `git diff services/api/src/schema.gql` shows only `reenrichMusicAlbum` gaining
        `musicBrainzUrl: String` and its new description;
      - `bin/npm api test -- music`, `bin/npm api run lint` and `bin/comments api` pass;
      - `tsc --noEmit` passes.

- [x] **T010** `[api]` Spec 0.2.0: relax the track count on the link path (`api/plan.md` step 4a).
      `chooseRelease` takes an option that accepts a release with more tracks than the album, set
      only by a link search; a release with fewer is still refused. No test files (the user writes
      them). *Done when:* `tsc --noEmit` passes, existing `142`/`148`/`150`/`167` suites still pass,
      and a link to a group whose release has extra tracks matches while one with fewer does not.
      → T003

### Group 2 — `web`: the dialog

Depends on T003: the argument and the keys must exist before the dialog sends them.

- [x] **T004** `[web]` In `src/actions/music.ts`, add `$musicBrainzUrl: String` to
      `REENRICH_MUSIC_ALBUM_MUTATION` and a `musicBrainzUrl: string` parameter to
      `reenrichMusicAlbumAction`, sent as typed. Add the dialog copy (`music.album.reenrichDialog.*`)
      and the four `errors.music.musicbrainz_link_*` messages to `messages/es.json` (the delta's
      Spanish copy) and `messages/en.json` (`web/plan.md` steps 1 and 5). → T003
      *Done when:* `bin/cli web node scripts/check-messages.mjs` and `tsc --noEmit` pass, and both
      catalogs carry the four keys.
- [x] **T005** `[web]` Write `src/components/music/ReenrichAlbumModal.tsx` on `components/ui/modal`,
      following `RetagAlbumModal.tsx`:
      - the field is prefilled with `https://musicbrainz.org/release-group/<mbid>` or empty;
      - a hint says that emptying it searches automatically;
      - Buscar submits the form and is disabled while pending; Cancelar only closes;
      - an error shows inline, keeps the dialog open and keeps the text, and
        `enrichment_in_progress` also refreshes;
      - on success, the dialog closes and the page refreshes.

      Make `ReenrichAlbumButton.tsx` open it, keeping the retag hint on the button, and pass
      `mbid={album.mbid}` from `app/(dashboard)/music/albums/[id]/page.tsx` (`web/plan.md` steps
      2–4; spec REQ-1). → T004
      *Done when:* `tsc --noEmit`, `bin/npm web run lint` and `bin/comments web` pass. On the dev
      stack, the button opens the dialog, and an unmatched album shows an empty field while a
      matched one shows its release-group link.

### Group 3 — verification and docs

- [x] **T006** `[docs] [P]` Add a `167` section to `docs/spec/graphql-contract.md`, after `166` or
      the last music section: the new `musicBrainzUrl` argument, the error table with the four keys
      and their exception classes, what `web` does with each, and the frozen points from
      `plan.md` § Contract Freeze. → T003
      *Done when:* the section names every key of the spec's error table, and `bin/comments` reports
      nothing for it.
- [x] **T007** `[docs]` Update the documentation:
      - root `CLAUDE.md` pipeline table, "Register title in DB" row: since `167` an owner can give
        an Apple or Spotify album's MusicBrainz release group by hand from "Volver a buscar en
        MusicBrainz" (prefilled with the current one, empty means automatic, a group that does not
        fit or belongs to another album is refused, the artist is never linked). Add spec ref `167`;
      - `services/api/CLAUDE.md`, `music/` section: the link branch of `reenrich` and
        `musicbrainz-link.ts`;
      - `services/web/CLAUDE.md`: `ReenrichAlbumModal`.

      → T005, T006
      *Done when:* each of the three files names `167`, and `bin/comments` reports nothing stale.
- [ ] **T008** `[docs]` Manual pass (`plan.md` § Verification, steps 1–8). On the dev stack, use a
      Spotify album whose catalog artist differs from MusicBrainz's credit. Album 4102 itself lives
      on ptor and needs a release deployed there. Record the outcome per AC in `spec.md`, ticking
      AC-1 to AC-9 or naming the blocker inline. → T005
      *Done when:* every AC from AC-1 to AC-9 is ticked or has its blocker named inline.
- [ ] **T009** `[docs]` Walk the acceptance criteria in `spec.md`:
      - tick AC-10 once the T001/T002 suites and `bin/npm api test` are green;
      - refresh `docs/spec/pending-acs.md` with `bin/pending-acs`;
      - set `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and `web/plan.md`, and
        `status: In Progress` here;
      - append the measurement entry to `docs/spec/history.md`.

      → T007, T008
      *Done when:* the five files carry their final status, and `bin/pending-acs --check` passes.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T008 | docs | Manual pass partly run on dev album 990082 (AC-1, AC-6, AC-7 and AC-11 observed holding). Not observed: AC-2 to AC-5 and AC-8 name album 4102, which lives on `ptor`; AC-9 and the "no fit keeps the match" check were not reached, because the dev MusicBrainz gate was paused by 503 backoff | A deployed release on `ptor`, or a calmer MusicBrainz |
| T009 | docs | AC-10 needs the T001/T002/T010 suites, which the user is writing | The user's tests |
