---
title: Music Late Enrichment Retag
spec_version: 0.1.1
author: Juan "Dientuki" Farias
created_at: 2026-12-12
last_updated: 2026-12-13
status: Implemented
services: [api]
---

# SPEC: Music Late Enrichment Retag (`spec.md`)

## Context & Goal

Spec `157` makes the filing of a music track wait for its album's MusicBrainz enrichment, up to a
fixed 10 minutes. It deliberately left one case out: when the 10 minutes pass before enrichment
settles, the track is filed with what the album holds then (no `MUSICBRAINZ_ALBUMID`,
`MUSICBRAINZ_RELEASEGROUPID`, `MUSICBRAINZ_TRACKID`, Apple's genre alone or none) and
nothing rewrites it afterwards. `144`'s retag only runs when an owner presses "Actualizar etiquetas",
and `153`'s cover rework rewrites only the cover.

On ptor (2026-12-12) this happened on three Spotify albums, all filed at their 10-minute deadline:
*Malignant Force* (album 2902), *Interrupt Request* (3060) and *LiveDieRepeat* (3171). MusicBrainz
settled 10 h, 5.5 h and 2.5 h later, because enrichment is one in-process chain behind a 1.1 s
request gate and one of the three also failed its first run with "Could not reach any music
catalog". The database then held the identity and the files did not, so a media server grouping by
`MUSICBRAINZ_ALBUMID` saw tracks with and without it. A second path leaves the same result with no
hold involved: spec `150`'s dedup boot pass folded a MusicBrainz duplicate into an already filed
Spotify row (*ZZ Top Greatest Hits*, *The Protomen: The Cover Up*), giving the row an identity after
its files were written. Five albums on ptor ended up with every file lacking data the database held.

Once this ships, an album that had a track filed without its MusicBrainz identity is rewritten
automatically, once, as soon as that identity exists. The rewrite is `144`'s album retag, started by
`api` without anyone pressing a button, exactly as `154`'s owed-retag sweep already does for a
changed compilation album artist. The 10-minute limit of `157` stays as it is: it is an
optimization that gets most albums right the first time, and this spec catches the rest. This
extends the "Transcode" stage of the root `CLAUDE.md` pipeline table (music filing and retag) and
needs an amendment to Article XII's fourth exception, because an automatic retag after a late
enrichment is a new case of in-place library write (`157`'s Out of Scope already says so). The
stage stays working.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Mark a file written without identity)**: When a track is filed and the album holds
      no MusicBrainz release (`MusicAlbum.editionMbid` is null) at the moment the track's tags are
      built, the album must be marked as having a file filed without identity. The mark is stored
      on the album, not derived. The `worker` decides to adopt an existing file (`128`) only after
      it has asked for the tags, so a filing that ends in an adoption may leave the mark set; the
      retag it causes never touches the adopted file (`144`), and no other harm follows. An album
      that already holds its release when a track's tags are built is not marked. There must be
      no moment at which a file is written without identity and the album is not marked,
      including when the identity arrives between reading the album and writing the mark.
- [ ] **REQ-2 (Owe a retag when the identity arrives)**: An album that is marked and now holds a
      MusicBrainz release must be marked as owing a retag (`MusicAlbum.retagOwedAt`,
      `retagOwedById`, spec `154` REQ-6), whichever path gave it the release: its own enrichment
      settling (`140`, `142`), a re-match (`148`), the dedup pass folding a duplicate into it
      (`150`) or any later path. The owed retag must be started within 2 minutes of the release
      appearing, with no user action, through the same album retag as `144` (every non-adopted
      filed track rewritten: ids, genres by `music_genres_max`, credits, cover kept).
- [ ] **REQ-3 (Attribution)**: An owed retag started by this spec is attributed to the album's
      earliest owner, the same way `155`'s `acquire_music` task acts in the name of the earliest
      ticker. An album with no owner is not retagged, and its mark is left as it is.
- [ ] **REQ-4 (Once)**: The mark is cleared in the same write that marks the retag as owed. A
      retag of the album started by anyone (an owner's "Actualizar etiquetas", `154`'s compilation
      switch or setting change, `144` 0.2.0's title change) while the album holds its release also
      clears the mark, since that retag already writes the identity. An album must therefore be
      rewritten once for this spec's cause, never repeatedly. A track filed later while the album
      holds its release does not mark it again.
- [ ] **REQ-5 (Idle and retry)**: An owed retag respects every rule that defers an album retag
      today (`144`: refused while the album has work in flight or a clean running). When the album
      is busy the retag is started when it is idle, with the owed mark kept across an `api`
      restart. A release that never arrives (no MusicBrainz match) leaves the files and the mark
      untouched and raises no error.
- [ ] **REQ-6 (Only forward)**: This spec acts on tracks filed after it ships. It must not scan or
      retag albums already in the library, and no boot pass is added. An album filed before this
      ships that still lacks its identity is corrected by "Actualizar etiquetas" (`144`), as today.
- [ ] **REQ-7 (Traceable)**: Each automatic retag started by this spec must log the album id and
      that it follows a file filed without the album's MusicBrainz identity, so a later change of
      those files can be traced to it (same purpose as `157` NFR-4).

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (No new external requests)**: Marking and the owed retag cause no MusicBrainz, Apple,
      Spotify or Cover Art Archive request of their own beyond what the retag of `144` already
      makes.
- [ ] **NFR-2 (Library writes bounded as `144`)**: The rewrite is `144`'s album retag and nothing
      else: audio never touched, adopted files never touched, checks before and after, never a
      second write on a mismatch, nothing copied, renamed or deleted. No new library write path is
      added. Article XII's fourth exception is widened by a constitution amendment ratified with
      this spec, which names the sixth case and the one new creator of retag items.
- [ ] **NFR-3 (Cheap when idle)**: With no marked album the per-minute check must do one cheap
      read and write nothing.
- [ ] **NFR-4 (Migration)**: One nullable column on `MusicAlbum`, no backfill (REQ-6).
- [ ] **NFR-5 (Tests)**: The marking at filing, its absence when the album holds its release,
      the owed mark after each path that gives a release, the clearing by another retag and the
      owner-less and no-release failure cases must have tests (Article IX: a mis-tagged file is
      noticed only in the media server).

## GraphQL Contract Delta

None — this feature does not cross the service boundary. It adds no query, mutation, field or
error: the retag it starts is `144`'s, already visible on the album page and in `MusicAlbumRetag`,
and `web`, `worker` and `music` read and send nothing new.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| — | none | — |

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicAlbum` | `filedWithoutIdentityAt DateTime?`: when a track of the album was last filed with no MusicBrainz release on the album (REQ-1). Cleared when `retagOwedAt` is set, or by any album retag that ran with the release present (REQ-4). | nullable, no default | No: null means no such file is known, and REQ-6 forbids looking for them in albums already filed |

The mark is stored because the release can appear by several paths (REQ-2), the dedup fold among
them, and none of them knows which files were written before it.

## Acceptance Criteria

- [ ] **AC-1**: Given an Apple or Spotify album acquired while MusicBrainz is unreachable (its
      host blocked from the `api` container), when its tracks are filed at `157`'s deadline and
      MusicBrainz is reachable again and the album's enrichment runs (e.g. "Volver a buscar en
      MusicBrainz"), then within 2 minutes the album's retag runs with no click, and every file
      carries the same `MUSICBRAINZ_ALBUMID`, a `MUSICBRAINZ_TRACKID` and the same
      `GENRE` list (`ffprobe -show_entries stream_tags`). The `api` log names the album as retagged
      after a file filed without identity.
- [x] **AC-2**: Given an album filed at `157`'s deadline whose enrichment never finds a release,
      when time passes (including an `api` restart), then no retag is created, the files are
      unchanged and no error is logged for it.
- [x] **AC-3**: Given the dedup pass folding a MusicBrainz duplicate into a Spotify album whose
      tracks were already filed with no identity (`150`), when the fold gives it the release, then
      the album is retagged once within 2 minutes.
- [x] **AC-4**: Given an Apple album whose enrichment settled before its tracks were filed, when
      it is acquired, then no retag is created for it by this spec.
- [ ] **AC-5**: Given an album marked as filed without identity, when an owner presses "Actualizar
      etiquetas" after the release appeared, then the mark is cleared and the sweep creates no
      second retag.
- [ ] **AC-6 (failure)**: Given an album marked and owing a retag while a clean (`146`) or an
      acquisition is running on it, when the minute passes, then no retag is created for it, the
      mark is kept, and it is started within 2 minutes of the album becoming idle, also after an
      `api` restart in between.
- [x] **AC-7 (failure)**: Given a marked album with no owner (every owner removed it), when its
      release appears, then no retag is created and nothing is logged as an error.
- [ ] **AC-8**: Given a track adopted instead of filed (`128`) while its album has no release,
      when the release appears and the album is retagged, then the adopted file is never touched
      (its bytes and modification time are unchanged).
- [x] **AC-9**: `grep -rn "writeMusicTags" services/worker/src --include=*.ts` still finds callers
      only in `music-file.job.ts` and `music-retag.job.ts`, outside tests.

## Out of Scope

- **Albums already in the library.** A scan of existing files or a boot pass was rejected (REQ-6):
  the five albums found on ptor are corrected with "Actualizar etiquetas".
- **Changing `157`'s 10-minute limit.** It stays a fixed value; this spec makes a late enrichment
  harmless instead of trying to avoid it.
- **Data the catalog itself lacks.** A track with no recording MBID in MusicBrainz stays without
  it; a retag cannot invent it. ISRC is not written at all since `164`.
- **Guests in `ARTISTS`.** A `feat.` guest the catalog does not separate (`154`, "never split by
  guessing") stays in `ARTIST` only.
- **Adopted files** and **orphan files from older editions** (e.g. Dream Theater's
  `1-01 Untethered Angel.opus`): never touched here.
