---
title: Remove ISRC From Music — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-13
status: Implemented
---

# PLAN: Remove ISRC From Music (`plan.md`)

## Approach

This is a deletion, so the plan is a list of what comes out and in what order. ISRC has three
independent paths and every one of them is cut, so that nothing is left to drift:

1. **Read**: `api`'s MusicBrainz client stops asking for `isrcs` and its mapper, types and the
   `CatalogTrack` shape stop carrying them.
2. **Store and expose**: the `MusicTrack.isrcs` column, its Prisma-to-entity mapping and the three
   GraphQL fields go.
3. **Write**: `buildMusicFileTags` stops producing `isrc`, `MusicFileTags` loses the field, and
   the worker's tag writer stops emitting it.

Nothing is reused or added: no helper, no flag, no setting. The one place that needs a deliberate
decision rather than a deletion is `edition-switch-target.ts`, which validates a JSON snapshot
persisted before this ships (see Risks).

The alternative, stopping only the file tag and keeping the column, was rejected by the user in
the spec.

A retag drops an existing `ISRC` tag with no extra code. `worker/python/music_tag.py` clears every
Vorbis, ID3 and MP4 tag and rewrites them from the payload, keeping only `PERCEPTOR_*` and the
cover (`kept_comments`, `kept_frames`, the `kept` map). Once the payload has no `isrc`, the tag
disappears on the next retag (spec AC-2). The cover-only rework (`153`, `replace_*_cover`) keeps
every other tag and is not changed.

## Order of Work

There is no codegen between `api` and its consumers (Article VIII). A consumer that still selects
a field `api` no longer serves gets `GRAPHQL_VALIDATION_FAILED`, and on the worker that fails the
filing. So the consumers stop asking first; `api` removes the fields last.

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | orchestrator | Edit `docs/spec/graphql-contract.md` (the `MusicFileTags` line) in the same commit as step 2, never before the consumers. |
| 1 | `web`, `music`, `worker` (parallel) | Each stops selecting the field while `api` still serves it. They touch disjoint services and share nothing but the frozen contract, so they run in parallel. |
| 2 | `api` | Removes the fields, the column and the MusicBrainz request parameter. It is the last code change because every consumer is already clear of the fields. |
| 3 | orchestrator | Docs: the amendments to `125`, `128`, `142`, `144`, `148` and the `CLAUDE.md` files. |

Steps 1 and 2 ship in one `PERCEPTOR_TAG`, so a deployed set never mixes them. The order matters on
the dev stack, where each service hot-reloads on its own.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. It only removes
fields. Record the temptations:

- **Do not keep `isrcs` as a deprecated field returning `[]`.** It would let a stale consumer limp
  on and hide a missed edit. The spec and AC-3 require it gone and a request for it to fail
  validation.
- **Do not leave `MusicFileTags.isrc` in the worker's selection "just in case".** The worker is the
  only consumer; if it still asks, the filing fails the moment `api` ships.
- **Do not touch `MusicAlbum.barcode`.** It is not ISRC and `142`'s matching reads it.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve and re-brief all four
services (Article VIII).

## Migrations

`api` owns one migration, applied by its own boot (`049` REQ-10) after the `backup` service's dump.

1. `remove_music_track_isrcs` — `ALTER TABLE music_tracks DROP COLUMN isrcs`. Created with
   `bin/cli api npx prisma migrate dev --name remove_music_track_isrcs` after deleting the field
   from `schema.prisma`, then the SQL is read to confirm it is only that one statement.
2. No backfill: nothing reads the column.

Reversibility: none in code. The data is lost on apply, which is why the dump precedes it. Restoring
means restoring the `backup` dump; re-adding the column would give empty values. Nothing depends on
the old values, so a rollback of the code alone would only need an empty `isrcs` column.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| `TRACK_SHAPE` in `api/src/music/edition-switch-target.ts` still requires `isrcs` | An edition switch whose snapshot is written after this ships has no `isrcs`, `parseEditionSwitchTarget` returns `null` and `music-library.service.ts` drops the pending switch with no error anywhere | Remove `isrcs` from `TRACK_SHAPE` and from `serializeEditionSwitchTarget`. A test parses a snapshot with and without `isrcs`. |
| A snapshot persisted before the upgrade still has `isrcs` | It must keep parsing, and the value must not reach the DB | The validator ignores unknown keys on tracks, and `trackData` writes explicit fields, so the extra key is dropped. The same test covers it. |
| A consumer still selects a removed field | `GRAPHQL_VALIDATION_FAILED`; on `worker` the `music-file` and `music-retag` jobs fail | Step order; AC-3's `grep` over all four services and the Python directory. |
| `inc=...isrcs` left in the MusicBrainz request | Silent: MusicBrainz keeps sending ISRCs the mapper then ignores, and each response is larger | `client.spec.ts` asserts the `inc` list without `isrcs` (AC-4). |
| An `ISRC` tag still written by one container format | Silent: a Vorbis file is clean and an MP3 (`TSRC`) or MP4 freeform (`ISRC`) still carries it | Remove all three writers in `music_tag.py` and make `write-tags.spec.ts` assert the absence per format. |
| MusicBrainz cached responses | Redis caches responses for 10 minutes keyed by URL; the URL changes with `inc`, so no stale response carries ISRCs | None needed; noted so nobody adds a cache flush. |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/npm worker test
bin/cli music npm test
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/cli api npx prisma migrate status
bin/comments api
bin/comments web
bin/comments worker
bin/comments music
grep -rni isrc services/api/src services/web/src services/worker/src services/music/src services/worker/python
```

The last command may find only the migration (kept as history), tests that assert absence and the
comments the locator convention allows (AC-3).

Manual pass, on the dev stack with music enabled:

1. AC-1: acquire a fresh album. `ffprobe -v quiet -show_entries stream_tags` on every filed track
   shows no `ISRC`, and still shows `MUSICBRAINZ_ALBUMID`, `MUSICBRAINZ_TRACKID`, `GENRE` and the
   cover.
2. AC-2: on an album whose files still carry `ISRC`, press "Actualizar etiquetas". After it, no
   file has `ISRC`, and a before/after dump of the other tags differs only by that tag.
3. AC-3: send `{ __type(name:"MusicTrack"){ fields{ name } } }` and see no `isrcs`; send a query
   selecting it and see the validation error.
4. AC-4 and AC-5: enrich an album that MusicBrainz matches; `mbid`, `editionMbid`, every
   `recordingMbid` and the genre list equal those of the same album before the change (compare with
   a copy taken first).
5. AC-6: `bin/mysql -e 'show columns from music_tracks'` has no `isrcs`, and the row count equals
   the count taken before.
6. AC-7: an album nobody retags still shows its `ISRC` tag.
