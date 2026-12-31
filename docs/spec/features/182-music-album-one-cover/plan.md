---
title: One cover picture for every track of an album — Implementation Plan
spec_version: 0.2.0
last_updated: 2026-12-31
status: Implemented            # Draft | Approved | Implemented
---

# PLAN: One cover picture for every track of an album (`plan.md`)

## Approach

The worker hashes the front cover of a library music file after it wrote or adopted it, and sends the hash with the report it already
makes. `api` stores it on the track. Three things read it:

1. **A filing (REQ-1).** `MusicFilingService.filed()` compares the album's stored hashes in the transaction that records the file. When
   filed tracks differ, it calls the existing `oweRetag` (`services/api/src/music-acquisition/owed-retag.ts`), and `154`'s one-minute
   sweep starts `144`'s retag once the album is idle. No new sweep, mark or retag path.
2. **The album page (REQ-4 to REQ-6).** `MusicAlbum.coverMismatch` is computed on read by one pure function. Nothing about the mix is
   stored.
3. **The library check (REQ-7, REQ-8).** An administrator's button creates one item per library file. A new job on `music-convert` reads
   each one. The run and its items follow `144`'s retag: claim, report, orphan allowance of one, reconciliation at the worker's boot.

The hash comes from the picture `153` already knows how to find: `front_cover()` in `services/worker/python/music_cover.py`. A new
`fingerprint` operation hashes what it returns. `extract` is not reused as it is, because it decodes the picture and answers "not found"
when it cannot, and here a picture Pillow cannot decode is still a picture.

**Alternative not taken: hash the prepared cover instead of the file.** It would save one read per filing. But a retag with no cover
available keeps the embedded picture, so the hash would describe a picture the file does not hold.

**Alternative not taken: the check inside the retag tables**, as `153`'s rework does. A retag item means "this file is about to be
written" and makes its album busy (`isRetagging`). NFR-4 says the check blocks nothing.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | docs | Article XII's tenth case (NFR-1) is ratified before any code can start such a retag |
| 1 | docs | `docs/spec/graphql-contract.md` gains the `182` section, copied from the spec |
| 2 | `api` | Owns the migration and the schema. The worker's new argument is refused by an `api` that does not know it |
| 3 | `worker`, `web` | Each consumes the frozen contract. They share nothing, so they run **in parallel** |
| 4 | docs | `CLAUDE.md` files, `history.md`, `pending-acs.md`, acceptance criteria |

Deploy `api` before or with the worker. An old worker with a new `api` sends no `cover`: files read as "not read", nothing breaks.

### Step 0: the amendment

Through `/constitution`, as a MINOR version. Article XII, fourth exception:

- "in nine cases only" becomes "in ten cases only";
- the new case: the album retag `api` starts by itself, with no user action, once a filing left the album's filed, non-adopted tracks with
  different embedded pictures, started when the album has no other music work in flight, in the name of its earliest owner. Only a filing
  marks the album, so a retag that could not write a file never causes another one;
- in the Check, the owed-retag sweep's list of marks also names this one, written only in the transaction that records a filing
  (`MusicFilingService.filed`).

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. What an implementer will want to change and must not:

- **`cover: null` and `cover: { sha256: null }` are different.** The first is "not read", the second is "read, and there is no picture".
  Collapsing them makes a failed read look like a file without a cover, and the album warns or is retagged for nothing.
- **`musicCoverCheckItem` is a query that writes.** It marks the item started, since there is no `…Started` mutation. A repeated claim of an
  item with no outcome must answer the same details, because the worker retries a lost answer.
- **`coverMismatch` says nothing about unread tracks.** An album filed before this feature reads `null` until it is checked (NFR-2).
- **`MusicCoverCheck` has no count of mixed albums** (decision 2), even though `api` could compute it.
- **`musicRetagItemFinished` takes `cover` for any outcome**, not only `RETAGGED`: a file whose audio check failed was written too.

## Migrations

One migration, additive, owned by `api`: `<timestamp>_182_music_file_cover`.

1. `music_tracks`: `coverSha256` CHAR(64) NULL and `coverReadAt` DATETIME NULL.
2. Enums `MusicCoverCheckStatus` (`QUEUED`, `RUNNING`, `COMPLETED`) and `MusicCoverCheckOutcome` (`READ`, `MISSING`, `FAILED`).
3. `music_cover_checks` and `music_cover_check_items`, as in the spec's table. The items cascade from the check, carry `trackId` with no
   foreign key, and have an index on `(checkId, outcome)`.

Backfill: none. Every existing track reads as never read (NFR-2).

Reversibility: dropping the two columns and the two tables loses only hashes, which a check reads again.

## Rules for the stored fingerprint

Every path that changes a track's library file must also write these two columns. `api` is the only writer.

| Event | `coverSha256` / `coverReadAt` |
| :-- | :-- |
| `musicTrackFiled` or `musicRetagItemFinished` with a valid `cover` | the hash (or null) / now |
| `musicTrackFiled` with no `cover` | null / null, logged |
| Retag `RETAGGED`, or `FAILED` with any reason except `retag_unwritable`, with no `cover` | null / null, logged: the file was, or may have been, written |
| Retag `NO_COVER`, or `FAILED` with `retag_unwritable`, with no `cover` | unchanged: nothing was written |
| Retag `MISSING` | null / null |
| `adoptHeld` (`api` adopts a file with no worker job) | null / null: nobody read it. The next check does |
| Clean `DELETED` or `MISSING` | null / null |
| Check `READ` | the hash (or null) / now |
| Check `MISSING` | null / null |
| Check `FAILED` | unchanged: nothing was learnt about the file |

A `sha256` that is neither null nor 64 lower-case hex characters is treated as "not read" and logged. It never fails the report.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| The same picture hashes differently per container | Every album with mixed formats is retagged on each filing and always warns | One hash of the picture's own bytes, tested over real MP3, Opus, FLAC and M4A files (NFR-7) |
| A retag that cannot write one file is marked again | An endless retag of the album, one a minute | Only `filed()` calls the mark. A test runs a retag with a failed item and a check, and asserts `retagOwedAt` stays null (REQ-2) |
| "Not read" stored as "no picture" | A false warning, or a retag nobody needed | The rules table above, one test per row |
| A new writer of `MusicTrack.filePath` forgets the fingerprint | The old file's hash is attributed to the new one | Today there are three that set or clear it: `filed()`, `adoptHeld()` and the clean's `settle`. All three are named in `api/plan.md`. The retag's rename and the folder move keep the bytes, so they keep the hash |
| A check over a large library holds the queue | Downloads wait behind thousands of reads | Check jobs carry a BullMQ priority. A job with none, as all others are, always goes first, so at most one read delays it |
| A check item is lost | The check reads `RUNNING` forever and REQ-8 refuses every new one | The worker turns any error into `FAILED`, and open items are enqueued again at both boots, `api`'s and the worker's |
| After `153`'s rework, the next filing always differs | One full retag of that album | Intended: the rework re-encodes an embedded picture, and decision 1 says the new one wins. It happens once per filing at most |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/cli worker npx --no -- tsc --noEmit
bin/npm worker test
bin/cli web npx --no -- tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments
git diff services/api/src/schema.gql
```

Do not run `web`'s `build` while the dev stack is up: it breaks the running pages.

Manual pass, in `Music-dev` only, on an album downloaded for the purpose:

1. **AC-1**: file all the tracks but one, change `music_cover_size`, download the last one. Within two minutes of the album being idle,
   `lastRetag` shows a new retag. Extract the picture of every file and compare with `sha256sum`.
2. **AC-2**: the same with one file at `chmod 444`. The dev worker runs as uid 1000, so the mode is enough. After ten minutes, count the
   album's `music_album_retags` rows. Then restore the mode and use the warning's button.
3. **AC-3, AC-7**: put a file with another picture where a missing track goes, so that it is adopted; strip the picture of another track.
   Run the check and read the album page.
4. **AC-4**: record `sha256sum` and `stat -c %Y` of every file under `Music-dev` before and after a check, and `diff` the two lists.
5. **AC-5**: send `startMusicCoverCheck` twice. The dev library may be too small to catch the first one running, so stop the worker first.
6. **AC-6**: with a check running, `docker compose kill worker`, start it again, and read `musicCoverCheck` until it is `COMPLETED`.

A check reads the whole library and writes nothing. AC-1 and AC-2 rewrite the files of the one test album. Neither runs `153`'s rework.
