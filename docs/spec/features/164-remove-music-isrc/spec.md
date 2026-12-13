---
title: Remove ISRC From Music
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-12
last_updated: 2026-12-13
status: Implemented
services: [api, web, worker, music]
---

# SPEC: Remove ISRC From Music (`spec.md`)

## Context & Goal

Perceptor reads each track's ISRC from MusicBrainz (spec `125`, `142`, `148`), stores it
(`MusicTrack.isrcs`), exposes it over GraphQL and writes the first one as an `ISRC` tag when it files
or retags the track (`128`, `144`). Nothing else uses it. The YouTube match (`126`, `139`) does not,
catalog matching and dedup (`142`, `150`) do not, the Spotify imports (`129`, `159`) explicitly do
not, Apple and Discogs never provide one, and `web` and `music` query the field without reading it.
Media servers do not group by it either: Navidrome's album identity is the MusicBrainz album id,
album artist, title and date.

Measured on ptor (2026-12-12), it only produces noise. 97 filed tracks carry no ISRC: 90 because the
MusicBrainz recording has none, 7 because no recording was matched. Several distinct tracks carry the
same ISRC (*The E•N•D*, *The Quiet Resistance*, *Best Of*), because Perceptor writes the first of the
list MusicBrainz returns for a recording and that list can hold one code shared by two recordings.
An album's files differ from each other in this tag, which made it the most common difference when
comparing tracks.

Once this ships, ISRC no longer exists in Perceptor: no request asks MusicBrainz for it, no column
stores it, no GraphQL field carries it and no file is written with it. This changes the "Transcode"
stage of the root `CLAUDE.md` pipeline table (music filing and retag) and the "Register title in DB"
stage (music catalog), by removing a field from each; both stay working. Files already in the library
keep their `ISRC` tag: the owner is the only user of this installation and prefers to clean them by
hand, so Perceptor adds no stripping of its own (see Out of Scope).

## Requirements

### Functional Requirements

- [ ] **REQ-1 (No ISRC in a file)**: A track filed by `128`'s `music-file` job must carry no `ISRC`
      tag, in any container (Vorbis, ID3, MP4). A file rewritten by `144`'s album retag (an owner's
      "Actualizar etiquetas", `154`'s compilation retag, `144` 0.2.0's title change) must carry no
      `ISRC` tag afterwards, even if it carried one before. Every other tag, the cover and the audio
      are written exactly as before, and the retag's checks before and after (Article XII,
      exception 4) are unchanged.
- [ ] **REQ-2 (Not read)**: `api` must not ask MusicBrainz for ISRCs, and must not read an ISRC
      from any catalog, response or field. A MusicBrainz response that happens to carry them is
      ignored without error.
- [ ] **REQ-3 (Not stored)**: `MusicTrack` must no longer hold ISRCs. No other table, cache or log
      line may carry one.
- [ ] **REQ-4 (Not exposed)**: The GraphQL fields that carry an ISRC must be removed (contract
      delta below). No consumer may request them.
- [ ] **REQ-5 (Nothing else changes)**: Enrichment (`140`, `142`, `148`), the edition switch
      (`151`), dedup (`150`), the YouTube match (`126`, `139`) and the Spotify imports (`129`,
      `159`) must produce the same outcome they produce today for the same input. No rule, ranking
      or comparison depended on ISRC, and none may start to.
- [ ] **REQ-6 (Specs that mention it)**: This spec supersedes, for ISRC only, the passages of `125`,
      `128`, `142`, `144` and `148` that read, store, expose or write it, and removes the ISRC
      wording from `163` (Draft, not yet implemented). Each affected Implemented spec records it
      in its Amendments section, and the root `CLAUDE.md` pipeline table and the service
      `CLAUDE.md` files drop the word.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Rollout order)**: There is no codegen between `api` and `web`, `worker` and `music`
      (Article VIII), and the six images ship under one `PERCEPTOR_TAG`. The consumers must stop
      requesting the three fields before `api` stops serving them, so that no deployed combination
      has a consumer asking for a field `api` no longer has.
- [ ] **NFR-2 (Irreversible migration)**: Dropping the column deletes data. The migration is
      applied by `api`'s own boot (`049` REQ-10), gated behind the `backup` service's dump, as
      every migration is. No backfill and no down migration are required.
- [ ] **NFR-3 (Library writes unchanged)**: Filing and retag add no new library write and no new
      path. Fewer tags are written, nothing else. Adopted files are never touched (Article XII).
- [ ] **NFR-4 (Tests)**: A filed file and a retagged file carrying no `ISRC` tag, and an enrichment
      against a MusicBrainz response that still includes ISRCs, must have tests (Article IX: a
      lingering tag is noticed only in the media server or a tag editor, not by a failing build).

## GraphQL Contract Delta

Three fields are removed. Nothing is added.

```graphql
type MusicTrack {
  # removed: isrcs: [String!]!
}

type MusicTrackDownloadDetails {
  # removed: isrcs: [String!]!
}

# service-only, worker reads it
type MusicFileTags {
  # removed: isrc: String
}
```

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| A client still selecting `isrcs` or `isrc` | `GRAPHQL_VALIDATION_FAILED` (`Cannot query field "isrcs"`) | none: an old client, not a user path (NFR-1 prevents it) |

Consumers: `web` drops `isrcs` from its `MusicTrack` selection and type (`actions/music.ts`,
`types/music.ts`); `music` drops it from the `MusicTrackDownloadDetails` selection and type
(`api/music-reports.ts`); `worker` drops `isrc` from the `MusicFileTags` selection, the tag payload
and the tag writer (`api/music-file-reports.ts`, `api/music-retag-reports.ts`, `music/write-tags.ts`,
`python/music_tag.py`). None of them renders or uses the value today. `docs/spec/graphql-contract.md`
changes in the same commit.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicTrack` | drop `isrcs` (`Json`) | — | No: nothing reads it |

## Acceptance Criteria

- [ ] **AC-1**: Given a fresh album, when it is acquired and filed, then no file has an `ISRC` tag
      (`ffprobe -show_entries stream_tags` on every track), and `MUSICBRAINZ_ALBUMID`,
      `MUSICBRAINZ_TRACKID`, genres and the cover are present as before.
- [ ] **AC-2**: Given an album whose files carry an `ISRC` tag from before, when its owner presses
      "Actualizar etiquetas", then after the retag no file has an `ISRC` tag, every other tag has
      the value it had, and the audio packets are unchanged (`144`'s own check).
- [x] **AC-3 (failure)**: A GraphQL request selecting `isrcs` on `MusicTrack` or
      `MusicTrackDownloadDetails`, or `isrc` on `MusicFileTags`, fails validation, and
      `grep -rni isrc services/api/src services/web/src services/worker/src services/music/src
      services/worker/python` finds nothing outside a migration and tests that assert its absence.
- [x] **AC-4 (failure)**: Given a MusicBrainz response for a recording that lists ISRCs, when an
      album is enriched, then it settles exactly as before with no error and nothing stored of them.
- [ ] **AC-5**: Given the same album enriched before and after this ships (MusicBrainz match,
      recording MBIDs, edition, genres), then `mbid`, `editionMbid`, every `recordingMbid` and the
      genre list are equal.
- [x] **AC-6**: `bin/cli api npx prisma migrate status` reports no pending migration, `music_tracks`
      has no `isrcs` column and its row count is the one it had before the migration.
- [ ] **AC-7**: Files already in the library are untouched by the upgrade: an album nobody retags
      still shows its `ISRC` tag afterwards.

## Out of Scope

- **Stripping the tag from files already in the library.** Rejected by the user: they are the only
  user of this installation and clean them by hand. Perceptor gains no bulk action, no boot pass and
  no Article XII amendment for it. A file loses its tag the next time its album is retagged (AC-2).
- **Recording MBIDs, genres and every other tag.** Unchanged (REQ-5).
- **Other identifiers (UPC and barcode).** `MusicAlbum.barcode` stays: it is not part of this
  request and `142`'s matching may read it.
- **Adopted files.** Never touched.
- **Reading ISRC from Spotify's Web API.** `158` and `159` do not use it either; this spec adds no
  reason to.
