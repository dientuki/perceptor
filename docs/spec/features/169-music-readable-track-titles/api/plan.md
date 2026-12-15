---
title: Readable music track titles and artist names — api slice
service: api
last_updated: 2026-12-15
status: Implemented
---

# PLAN: Readable music track titles and artist names — `api` (`api/plan.md`)

## Scope

`api` owns everything in this feature but the page: the two columns and their migration, the
Japanese-to-romaji converter, the `musicReadableNames` query and the `setMusicReadableNames`
mutation, the effective values in every display, tag and path site, the retag mark for filed
albums, and `168`'s merge rule for the new column. `music` and `worker` are not touched: the filing
and the retag already write whatever `api` sends. `web` owns the button and the table.

Read `../spec.md` (all of it, the contract is frozen) and `../plan.md` before starting. Writes stay
inside `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + `prisma/migrations/<ts>_music_readable_names/` | Modified / New | `MusicTrack.titleOverride String? @db.VarChar(1024)`, `MusicArtist.nameOverride String? @db.VarChar(512)`, each under a `// Spec 169, Data Model Changes` locator |
| `package.json`, `package-lock.json` | Modified | `kuromoji@0.1.2`, `wanakana@5.3.1` as production dependencies (exact versions) |
| `src/types/kuromoji.d.ts` | New | the minimal typing for `kuromoji.builder({ dicPath }).build(cb)` and the token fields used (`surface_form`, `reading`, `pos`, `word_type`); the package ships none |
| `src/music/readable-names.ts` | New | pure: `isJapanese(text)` (REQ-1), `effectiveTrackTitle`, `effectiveArtistName`, `effectiveArtistCredit` (REQ-6) |
| `src/music/romaji.ts` | New | pure given a tokenizer: `toRomaji(text, kind: 'title' \| 'artist', tokenize)` (REQ-3) |
| `src/music/japanese-tokenizer.ts` | New | builds a kuromoji tokenizer from the package's `dict/` and returns it, never caching it |
| `src/music/music-readable-names.service.ts` + `.resolver.ts` | New | the query and the mutation |
| `src/music/entities/music-readable-names.entity.ts`, `dto/music-readable-names.input.ts` | New | the four types and two inputs of the delta |
| `src/music/entities/music-track.entity.ts`, `music-artist.entity.ts`, `music-album.entity.ts` | Modified | `catalogTitle`, `titleEdited`; `catalogName`, `nameEdited`; `hasJapaneseNames` |
| `src/music/rows.ts` | Modified | `toMusicTrack`, `toMusicArtist`, `toMusicTrackArtists` return effective values plus the catalog fields; the track and artist selects include the override columns |
| `src/music/music-album.resolver.ts` | Modified | `hasJapaneseNames` field |
| `src/music-acquisition/owed-retag.ts` | New | `oweRetag(tx, albumIds)`, moved out of `music-artist-merge.service.ts`'s private `owe()` |
| `src/music/music-artist-merge.service.ts` | Modified | calls `oweRetag`; REQ-8's `nameOverride` rule on a merge |
| `src/music-acquisition/music-file-tags.ts` | Modified | `title`, `artist`, `albumArtist`, `artists` effective |
| `src/music-acquisition/music-library-paths.service.ts` | Modified | `trackStem` gets the effective title; `albumFolder` gets the effective album artist name (only for a folder not fixed yet) |
| `src/music-acquisition/music-acquisition.service.ts`, `music-download.projection.ts` | Modified | `/downloads` artist name and track titles effective |
| `src/music/music-library.service.ts`, `src/music/artist-rows.ts`, `src/calendar/calendar.service.ts` | Modified | display names effective, where they read `artist.name` for display |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `MUSIC_TRACK_NOT_IN_ALBUM`, `MUSIC_ARTIST_NOT_IN_ALBUM`, `MUSIC_READABLE_NAME_TOO_LONG` |
| `src/schema.gql` | Regenerated | — |

## Existing code to reuse

- `src/music/album-title.ts`: the pattern. `effectiveTrackTitle`/`effectiveArtistName` mirror
  `effectiveAlbumTitle` (`override ?? catalog`), and `MAX_ALBUM_TITLE`'s code-point length check
  (`[...title].length`) is the one to copy.
- `src/music/rows.ts`'s `toMusicAlbum`: how `title`/`catalogTitle`/`titleEdited` are mapped; do the
  same for tracks and artists.
- `src/music/ownership.ts`'s `ownedAlbumWhere(userId)` for both operations, as
  `music-album-title.service.ts`'s `owned()` uses it, answering `MUSIC_NOT_AVAILABLE`.
- `MediaCapabilitiesService.assertMusicEnabled()` first, as every music operation does.
- `MusicRetagService.busyReason(tx, albumId)`: REQ-10's refusal, thrown as
  `i18nError.conflict(busy)`, exactly the key `setMusicAlbumTitle` throws.
- `music-artist-merge.service.ts`'s `owe()`: moved verbatim to `owed-retag.ts` as
  `oweRetag(tx, albumIds)`; `168` keeps its behaviour. The sweep in `music-owed-retag.service.ts`
  is unchanged and does the rest.
- `src/music/track-artists.ts`'s `parseCreditedArtists` and the `MusicTrackArtist` rows
  (`position`, `name`, `artistId`) to find which artist row a credited name is.
- `src/music/various-artists-artist.ts`: the album artist of a compilation is *Various Artists*,
  which is Latin; nothing special is needed, but do not propose it.

## Steps

1. **Migration and dependencies.** Add both columns; run `bin/cli api npx prisma migrate dev`.
   Add the two packages with exact versions; `bin/audit api` must stay green.
2. **`readable-names.ts`.** `isJapanese` tests for `\p{Script=Han}`, `\p{Script=Hiragana}`,
   `\p{Script=Katakana}` (the long-vowel mark `ー` is `Common`; it never makes a title Japanese on its
   own). `effectiveArtistCredit(credit, credited, artistsById)` rebuilds the credit string by
   replacing each credited artist's catalog name, in order, with that artist's effective name. A
   credit whose names cannot all be found in the string is returned unchanged.
3. **`romaji.ts`.** The rule measured in `../plan.md` § Approach, in this order:
   - split the text into Japanese runs and everything else; the rest passes through unchanged;
   - in a run, split on katakana `ノ`/`ヲ` and hiragana `の`/`を` as particles (`no`, `wo`);
   - tokenize each remaining piece (converted to hiragana) with kuromoji, take each token's
     reading (this is what turns kanji into kana), and start a new word before a token that is a
     known (`word_type === 'KNOWN'`) noun, verb, adjective or adverb of two or more kana, when the
     current word already holds two or more kana; a final `に`/`と`/`で` and an inner `と` are
     particles, and `な` after an adjectival noun is a particle;
   - kana to romaji with wanakana in Hepburn, then: `ー` repeats the previous vowel, small `ッ`
     doubles the next consonant, `n'` becomes `n`;
   - `kind: 'title'`: particles lower case, every other word capitalized (the first word always);
     `kind: 'artist'`: every part capitalized.
   The tokenizer is a parameter so the unit test can pass the real one once per suite.
4. **`japanese-tokenizer.ts`.** `buildTokenizer(): Promise<Tokenizer>` resolves the package's
   `dict/` path with `require.resolve('kuromoji/package.json')`, builds, and returns. The service
   calls it inside each request and keeps no reference afterwards.
5. **Effective values in the mappers.** `rows.ts`: `toMusicTrack` returns `title` effective,
   `catalogTitle`, `titleEdited`; `toMusicArtist` returns `name` effective, `catalogName`,
   `nameEdited`; `toMusicTrackArtists` returns each credit's `name` as its linked artist's effective
   name; the track's `artistCredit` field returns `effectiveArtistCredit`. Add the override columns
   to every select these mappers read (the `*_INCLUDE`/`*_SELECT` constants at the top of the file).
6. **`hasJapaneseNames`** on `MusicAlbum` (`music-album.resolver.ts`): true when any track's
   effective title, the album artist's effective name, or any linked track artist's effective name is
   Japanese. One query over the album's tracks with their `trackArtists.artist`; no conversion runs.
7. **The query.** `musicReadableNames(albumId)`: owned check, then the album's tracks (disc and
   position order) and the distinct artists (album artist plus linked track artists) whose
   *effective* value is Japanese. Return empty lists without building the tokenizer when there are
   none. Otherwise build it once, convert each, and return.
8. **The mutation.** `setMusicReadableNames(albumId, tracks, artists)`:
   1. music enabled, owned album;
   2. every `trackId` must be a track of the album (`MUSIC_TRACK_NOT_IN_ALBUM`, `{ trackId }`) and
      every `artistId` the album artist or linked by one of its tracks (`MUSIC_ARTIST_NOT_IN_ALBUM`,
      `{ artistId }`);
   3. normalize each value: trimmed, null or empty or equal to the catalog value means `null`;
      over 1024 (titles) or 512 (names) code points is `MUSIC_READABLE_NAME_TOO_LONG` with
      `{ name: <catalog value> }`;
   4. one transaction: `busyReason(tx, albumId)` → conflict; write every override; collect the
      albums whose filed tracks changed (this album when one of its tracks with a non-adopted
      `filePath` changed title or credits a renamed artist; for each renamed artist, every album
      holding a filed track crediting it or whose album artist it is); `oweRetag(tx, those)`;
   5. return the album through `toMusicAlbum` with its tracks.
   A value equal to the stored one is not a change and marks nothing.
9. **Tags and paths.** `music-file-tags.ts`: `title` effective, `artist` from the effective
   credit (fallback the effective album artist name), `albumArtist` effective (the compilation
   setting is unchanged), `artists` from each linked artist's effective name. Select the override
   columns where the track, album artist and track artists are read.
   `music-library-paths.service.ts`: `trackStem` gets the effective title; `folderFor` passes the
   effective album artist name to `albumFolder`. `libraryFolder` already fixes a filed album's
   folder (REQ-9), and `renamedFolder` (144's rename) keeps the parent as is, so it needs no change.
   The adoption check matches by folder and track-number prefix and needs no change.
10. **Display sites.** Effective name or title in `music-acquisition.service.ts` (the
    `/downloads` `artistName` map and the tracks it hands to `music-download.projection.ts`),
    `music-library.service.ts` (the `artistName` it returns), `calendar.service.ts`'s album
    `artistName`, and `artist-rows.ts` if it maps for display. Leave the matching sites alone:
    `music-reports.service.ts` (`MusicTrackDownloadDetails`), `music-torrent.service.ts` (the
    artist query and ranking), `music-catalog-link.service.ts`, `music-enrichment.service.ts`,
    `music-registration.service.ts`, `album-dedup-plan.ts`, `album-link-match.ts`,
    `disc-video-pairing.ts` and the 129/161 resolvers. Their `artist.name`/`track.title` reads stay
    raw.
11. **`168`'s merge (REQ-8).** When folding a row into the survivor, if the survivor's
    `nameOverride` is null and the other's is not, copy it.
12. **Errors and SDL.** The three keys with their English text; regenerate `schema.gql` and check
    it against `../spec.md`'s delta.

## Contract obligations

`api` exposes exactly the delta in `../spec.md`, and:

- `MusicTrack.title`, `MusicArtist.name` and `MusicTrack.artistCredit` are effective everywhere a
  `MusicTrack`/`MusicArtist` is returned (album page, artist page, Mi música, playlists, devices,
  compilation credits), never the raw column.
- `catalogTitle`/`catalogName` are always the raw column.
- `musicReadableNames` never writes; `setMusicReadableNames` writes all or nothing.
- Errors: `MUSIC_NOT_AVAILABLE` (not owned), `MUSIC_TRACK_NOT_IN_ALBUM`, `MUSIC_ARTIST_NOT_IN_ALBUM`,
  `MUSIC_READABLE_NAME_TOO_LONG`, and `busyReason`'s key as a conflict.

## Tests

Owed under Article IX, each a failure that shows nowhere:

- `src/music/readable-names.spec.ts`: `isJapanese` over katakana, hiragana, kanji, mixed with
  Latin, Latin only, Hangul and Cyrillic (readable), `ー` alone; `effectiveArtistCredit` with a
  renamed artist, two artists, and a credit whose name is not in the string.
- `src/music/romaji.spec.ts`: with the real tokenizer (built once in `beforeAll`), all 41 Japanese
  titles of album 4392 (`ソウゲンノカゼ` → `Sougen no Kaze`, `敏感な風景 ~Short size~` →
  `Binkan na Fuukei ~Short size~`, `テヲトリアッテ` → `Te wo Toriatte`, …) pinned to the output
  measured when it is written; a comment-free table lists, beside each, the video's spelling, so
  the differences are visible in the test itself. Plus `藤間仁` as an artist.
- `src/music/music-readable-names.service.spec.ts`: refusals (track and artist outside the album,
  too long, busy) leave nothing written; equal-to-catalog clears; an artist rename marks every album
  holding a filed track that credits it and no other; an adopted-only album is not marked; the query
  builds the tokenizer again on a second call (no caching); no tokenizer is built when nothing is
  Japanese.
- `src/music-acquisition/music-file-tags.spec.ts` and `music-library-paths.service.spec.ts`
  (extend): with overrides set, `title`/`artist`/`albumArtist`/`artists` and the stem and new
  folder use them; a fixed `libraryFolder` is returned unchanged.
- `src/music-acquisition/music-reports.service.spec.ts` (extend): with overrides set,
  `MusicTrackDownloadDetails`' title and artist names stay the catalog ones (REQ-7).
- `src/music/music-artist-merge.service.spec.ts` (extend): REQ-8's override rule, and that `owe`
  moved without changing which albums are marked.

Not owed: the resolver wiring (a missing field fails `web`'s typecheck against the SDL at once),
`japanese-tokenizer.ts` (covered through `romaji.spec.ts`).

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api run test
bin/comments api
bin/audit api
bin/cli api npx prisma migrate status
```

All green, and `src/schema.gql` matching `../spec.md`'s delta.
