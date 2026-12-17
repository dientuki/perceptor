---
title: NFR-6 measurement — REQ-16 wider album-title normalization
last_updated: 2026-12-17
status: Approved         # dev measured, ptor skipped; author's OK recorded (AC-19)
---

# NFR-6 measurement (`150` 0.4.0, REQ-16)

Compares `git show HEAD:services/api/src/music/catalog/album-match.ts` with the T014 version, per
artist, over every stored album. Read-only: nothing was written to either database.

Method: a throwaway script (scratchpad, not committed) transpiles both files and, for each artist
row, lists (1) every `editionKey` group whose membership changes, grouping by the stored `artistId`
(the real key also carries the Apple artist id, so Apple-artist splits like Tank are REQ-15's job,
not this rule's), and (2) every `sameAlbum(…, { withinArtist: true })` pair that appears or
disappears.

## This installation (dev)

albums: 146, artists: 9, artists changed: 1, pairs appearing: 3, pairs disappearing: 0

### Artist 990010: The Seatbelts (27 albums)
- editionKey group split/removed: #990126 ITUNES "COWBOY BEBOP Knockin'on heaven's door Original Soundtrack FUTURE BLUES" (18 tr, 2001-08-29)
- editionKey group split/removed: #990130 ITUNES "COWBOY BEBOP - Knockin' on Heaven's Door (Original Motion Picture Soundtrack - Future Blues)" (24 tr, 2001-08-29)
- editionKey group split/removed: #990139 ITUNES "[COWBOY BEBOP Knockin'on heaven's door] Original Soundtrack FUTURE BLUES -limited edition-" (24 tr, 2001-08-29)
- editionKey group now: #990126 ITUNES "COWBOY BEBOP Knockin'on heaven's door Original Soundtrack FUTURE BLUES" (18 tr, 2001-08-29) | #990130 ITUNES "COWBOY BEBOP - Knockin' on Heaven's Door (Original Motion Picture Soundtrack - Future Blues)" (24 tr, 2001-08-29) | #990139 ITUNES "[COWBOY BEBOP Knockin'on heaven's door] Original Soundtrack FUTURE BLUES -limited edition-" (24 tr, 2001-08-29)
- sameAlbum pair appears: #990126 ITUNES "COWBOY BEBOP Knockin'on heaven's door Original Soundtrack FUTURE BLUES" (18 tr, 2001-08-29) <-> #990130 ITUNES "COWBOY BEBOP - Knockin' on Heaven's Door (Original Motion Picture Soundtrack - Future Blues)" (24 tr, 2001-08-29)
- sameAlbum pair appears: #990126 ITUNES "COWBOY BEBOP Knockin'on heaven's door Original Soundtrack FUTURE BLUES" (18 tr, 2001-08-29) <-> #990139 ITUNES "[COWBOY BEBOP Knockin'on heaven's door] Original Soundtrack FUTURE BLUES -limited edition-" (24 tr, 2001-08-29)
- sameAlbum pair appears: #990130 ITUNES "COWBOY BEBOP - Knockin' on Heaven's Door (Original Motion Picture Soundtrack - Future Blues)" (24 tr, 2001-08-29) <-> #990139 ITUNES "[COWBOY BEBOP Knockin'on heaven's door] Original Soundtrack FUTURE BLUES -limited edition-" (24 tr, 2001-08-29)


Reading: the only change is the intended one. The three `Knockin'` collections (18, 24 and 24
tracks) now share one `editionKey`. Nothing disappears. The three pairs are all `ITUNES` with
`ITUNES`: `sameAlbum` is not what folds them, REQ-15's tracklist join is, so the 18-track one stays
a separate row until REQ-16 puts it in the same group (AC-15).

## `ptor`

Skipped by the author's decision (2026-12-17): `ptor-db-1` is stopped, and measuring it means starting
another installation's database. Only this installation was measured.

## Author's OK (AC-19)

Given by the author on 2026-12-17, for this installation's measurement only (`ptor` skipped): REQ-16 stays as written.
