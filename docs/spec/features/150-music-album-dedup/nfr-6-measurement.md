---
title: NFR-6 measurement — REQ-16 wider album-title normalization
last_updated: 2026-12-18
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

## REQ-19 (0.5.0, NFR-7): `ptor`, 2026-12-18

Same method, comparing `git show HEAD:…/album-match.ts` with the REQ-19 version over a read-only
export of `ptor`'s albums (catalog titles, not hand titles). Only the title key is compared, per
artist, since REQ-19 touches nothing else.

albums: 4186, titles whose key changes: 100, same-artist pairs joined: 0, split: 0

Every change reads `&`, `'n'`, `N'` or `n` as `and`. A first draft also turned the `N` of `D.N.A.`,
`N.Y.C.`, `S.U.N.Y.` and `E.N.D.` into `and`; the rule was narrowed to an `n` between two words of
at least two letters before it landed, and those keys no longer change. The `n` changes, and a
sample of the ampersand ones:

- "rock ´n roll again (Djhekma remix bootleg)" -> "rock and roll again djhekma remix bootleg"
- "Hyde 'n' Chic" -> "hyde and chic"
- "The Beginning & The Best of the E.N.D." -> "beginning and the best of the e n d"
- "DON'T YOU WORRY (Dubdogz & Mark Ursa remix)" -> "dont you worry dubdogz and mark ursa remix"
- "We Sold Our Soul for Rock 'N' Roll" -> "we sold our soul for rock and roll"
- "Gods Of Rock N Roll (feat. Steve Stevens)" -> "gods of rock and roll feat steve stevens"
- "Gods Of Rock N Roll (Stripped Down Orchestral Mix) [feat. Steve Stevens]" -> "gods of rock and roll stripped down orchestral mix feat steve stevens"
- "It’s Only Rock ’n’ Roll" -> "its only rock and roll"
- "Gods of Rock n Roll (stripped down orchestral mix)" -> "gods of rock and roll stripped down orchestral mix"
- "Gods of Rock n Roll" -> "gods of rock and roll"
- "Jets 'n' Guns (Original Soundtrack)" -> "jets and guns"
- "Jets 'n' Guns Gold (Original Soundtrack)" -> "jets and guns gold"
- "Jets 'N' Guns 2 (Original Game Soundtrack)" -> "jets and guns 2"
- "From Rock ’n’ Roll to Heavy Metal" -> "from rock and roll to heavy metal"
- "Die For Rock 'n' Roll" -> "die for rock and roll"
- "Personal Rock N' Roll" -> "personal rock and roll"
- "Rollin' & Scratchin (Karetus Remix)" -> "rollin and scratchin karetus remix"
- "Around the World (Tom & Jame Remix)" -> "around the world tom and jame remix"
- "One More Time (Magnificence & Marc Volt 2015 Refix)" -> "one more time magnificence and marc volt 2015 refix"
- "Veridis Quo (Y&V remix)" -> "veridis quo y and v remix"
- "Black Clouds & Silver Linings" -> "black clouds and silver linings"
- "Live & Alive" -> "live and alive"

The pair that prompted 0.5.0 is not in this list: the MusicBrainz release group was never stored on
`ptor`. The linker compares it against MusicBrainz's discography listing, and AC-20's test covers it.
