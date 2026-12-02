---
title: Spotify playlist import — api slice
service: api
last_updated: 2026-12-01
status: Implemented
---

# PLAN: Spotify playlist import — `api` (`api/plan.md`)

## Scope

`api` owns everything in this feature except rendering:

- the migration;
- the embed-page reader;
- the MusicBrainz recording search and the matcher;
- the background run (match, register, own, acquire);
- the shared match and the hand correction;
- the per-user removal marks;
- the seven new GraphQL operations and their errors.

It does **not** touch `music`, `worker`, any queue payload or either media root. Acquisition goes
through `MusicAcquisitionService.acquireTrack`, unchanged, and from there `126`–`128` take over as
they already do. It writes no `web` code.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + `prisma/migrations/<ts>_music_playlists/` | Modified / New | `MusicPlaylistSyncState`, `UserMusicPlaylist`, `UserMusicPlaylistEntry`, `SpotifyTrackMatch`, `UserMusicPlaylistRemoval` (see `../plan.md` § Migrations); back-relations on `User` and `MusicTrack` |
| `src/clients/spotify-embed/client.ts` | New | `SpotifyEmbedClient.playlist(spotifyId)`: one anonymous `GET https://open.spotify.com/embed/playlist/<id>` with a fixed generic browser User-Agent, no cookies, a timeout; 404 → `playlist_not_found`, network/timeout/5xx → `playlist_unavailable` |
| `src/clients/spotify-embed/parse.ts` | New | Pure: HTML → `{ name, ownerName, coverUrl, entries: { spotifyTrackId, title, artistLine, durationMs }[] }`, or a typed `EmbedShapeError(field)`. The path is `props.pageProps.state.data.entity`; `type` must be `playlist`. Each `trackList[]` item needs `uri` `spotify:track:<id>`, `title` and `subtitle`; `duration` is optional. An entity marked unplayable or absent → `playlist_not_found`. |
| `src/clients/spotify-embed/playlist-reference.ts` | New | Pure: REQ-1's URL/URI forms → 22-char base-62 id, or `playlist_url_invalid`. A sibling of `tmdb-lists/list-reference.ts`. |
| `src/clients/musicbrainz/client.ts` (+ `types.ts`, `mappers.ts`) | Modified | `searchRecordings(title, artist)`: `GET /ws/2/recording?query=…&limit=25`, through the existing gate. It maps each recording's id, title, length, artist-credit phrase and first credited name, plus its releases' status and release group (id, primary type, secondary types, first-release date). |
| `src/music-playlists/recording-match.ts` | New | Pure: REQ-4's qualify rule and album-choice order, plus the in-edition track match for REQ-5. Copies `normalizeTitle`/`normalizeArtist`/version markers/`durationToleranceMs` from `services/music/src/match/score.ts` (see Existing code). |
| `src/music-playlists/music-playlists.service.ts` | New | import/sync/remove, the scoped reads, the correction, the restore and the entry projection |
| `src/music-playlists/playlist-run.service.ts` | New | The detached background run, its Redis claim and the boot release |
| `src/music-playlists/music-playlists.resolver.ts` + `entities/` | New | The SDL from `../spec.md`, code-first |
| `src/music-playlists/music-playlists.module.ts` | New | Imports `MusicModule` (registration, library) and the acquisition module |
| `src/music/playlist-removal-marks.ts` | New | Pure-ish helper `markRemovedForCaller(tx, userId, albumIds)`, called from `music-library.service.ts`. It lives in `music/` so the dependency stays `music-playlists → music`, never the reverse. |
| `src/music/music-library.service.ts` | Modified | `removeAlbum`/`removeArtist` call `markRemovedForCaller` inside their existing transaction, **before** any album delete (the cascade would erase the matches the marks are derived from) |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `MUSIC_PLAYLIST_URL_INVALID`, `MUSIC_PLAYLIST_NOT_FOUND`, `MUSIC_PLAYLIST_UNAVAILABLE`, `MUSIC_PLAYLIST_ENTRY_NOT_FOUND`, `MUSIC_PLAYLIST_NO_MATCH`, `MUSIC_PLAYLIST_TRACK_NOT_IN_ALBUM` |
| `src/app.module.ts` | Modified | Register `MusicPlaylistsModule` |
| `CLAUDE.md` | Modified | A `music-playlists/` and `clients/spotify-embed/` entry in the module map |

## Existing code to reuse

- `src/clients/musicbrainz/client.ts` is the **only** way to reach MusicBrainz. Its FIFO gate
  (`MIN_START_INTERVAL_MS`), 503 backoff, User-Agent and `catalog_unavailable` mapping all apply to
  the new `searchRecordings`. Do not open a second client or a second gate.
- `MusicRegistrationService.addAlbum(mbid, userId)` (`src/music/music-registration.service.ts`) is
  REQ-5's register-and-own step. It reuses existing rows, handles `P2002`, links the owner and never
  follows the artist. Call it unchanged. For the edition's tracks afterwards, read `MusicTrack` rows
  by `albumId` and do not call MusicBrainz again.
- `MusicAcquisitionService.acquireTrack(trackId, userId)` (`src/music-acquisition/`) is REQ-6. It
  checks `music_enabled` and ownership, adopts a held file, takes the album lock and is idempotent.
  Call it unchanged. Its `type_disabled` throw is how a run notices music was turned off (REQ-13).
- `music/ownership.ts`'s `ownedAlbumWhere(userId)` is the REQ-8b check that `trackId`'s album is
  the caller's.
- `MediaCapabilitiesService.assertMusicEnabled()` gates import, sync, both queries and the two entry
  mutations. `removeMusicPlaylist` is not gated.
- `i18nError.*` with `ERROR_KEYS`, never a bare Nest exception.
- `125`'s discography claim pattern (`discographyClaimKey`, `SET NX EX`, refresh after each unit,
  `onApplicationBootstrap` → release). Copy its shape for `music:playlist:<playlistId>`.
- `src/tmdb-lists/` is the model for a per-user list module: `list-reference.ts`, the
  `Query.tmdbList(id)` → `null` for a non-owner, and the service/resolver split.
- `DownloadError` (the existing `{ key, retryable }` object type) for `MusicPlaylist.lastError` and
  `MusicPlaylistEntry.lastError`.
- `testing/music-prisma.fake.ts` and `testing/music-harness.ts` (`music-acquisition/`) for service
  tests. Extend the fake with the four new models rather than writing a second fake.
- `services/music/src/match/score.ts` is the **source** of the copied normalizer. Copy
  `NOISE_WORDS`, `normalizeTitle`, `normalizeArtist`, the version-marker set and
  `durationToleranceMs`, with the same constants, and put a `// Spec 129, REQ-4` locator on the copy.
  Do not import across services.

## Steps

1. **Schema and migration.**
   - Add the enum and four models from `../spec.md` § Data Model Changes:
     - `UserMusicPlaylist.syncState` default `SYNCING`;
     - `UserMusicPlaylistEntry` id (`playlistId`, `position`), `errorKey` nullable;
     - `SpotifyTrackMatch.trackId` → `MusicTrack` `onDelete: Cascade`, `chosenByUser` default
       `false`;
     - `UserMusicPlaylistRemoval` id (`userId`, `spotifyTrackId`).
   - Run `bin/npm api run prisma:migrate --name music_playlists`.
2. **Error keys** and their English messages.
3. **`playlist-reference.ts`.** Accept:
   - `https://open.spotify.com/playlist/<id>` and `…/intl-xx/playlist/<id>`, with any query or
     fragment;
   - `spotify:playlist:<id>`.

   Refuse every other kind (`album`, `artist`, `track`, `show`, `episode`) and any id that is not 22
   base-62 characters.
4. **`spotify-embed/parse.ts` and `client.ts`.**
   - The parser never returns a partial result. Every missing field throws `EmbedShapeError` with
     the field path.
   - The client logs `Spotify embed shape: missing <path>` at warn level and never the body
     (NFR-1). It maps `EmbedShapeError` to `playlist_unavailable`.
   - `possiblyTruncated` is `entries.length === 100`.
5. **`MusicBrainzClient.searchRecordings`.**
   - The query is `recording:"<title>" AND artist:"<artist>"`, with Lucene special characters
     escaped.
   - A 400 maps to an empty list, not `not_found`: a search has no "unknown id".
6. **`recording-match.ts`.**
   - `qualifies(entry, recording)` applies REQ-4's three rules. The artist score is the better of
     the whole artist line and its first `, `-segment against the recording's credit phrase and its
     first credited name.
   - `chooseReleaseGroup(qualifying)` applies REQ-4's four-step order over every release of every
     qualifying recording, considering `Official` releases first.
   - `matchInEdition(entry, recordingMbid, tracks)` matches by recording id first, then by title
     and duration.
7. **`playlist-run.service.ts`.**
   - `run(playlistId)` takes the claim, or returns if it is held.
   - It loads the entries and the owner, then walks the entries in position order. For each entry:
     1. skip it if a removal mark exists for (`userId`, `spotifyTrackId`) and the matched album, if
        any, is not owned again by the user (see Decisions);
     2. read `SpotifyTrackMatch`; when there is none, call `searchRecordings` → `chooseReleaseGroup`;
        when nothing qualifies, write the entry's `errorKey` `playlist_no_match` and continue;
     3. call `addAlbum(rgMbid, userId)`;
     4. call `matchInEdition`; when nothing matches, write `playlist_track_not_in_album` and
        continue;
     5. create the shared match, tolerating `P2002`; never overwrite a `chosenByUser` row;
     6. call `acquireTrack`;
     7. clear the entry's `errorKey`.
   - Error handling:
     - `catalog_unavailable` on an entry is written to that entry and the run continues (NFR-5);
     - `type_disabled` stops the run, writes `FAILED` + `type_disabled`, and releases the claim;
     - any other error on an entry is written as that entry's key and the run continues.
   - Refresh the claim after each entry.
   - At the end, write `READY`, or `FAILED` + `catalog_unavailable` when every attempted entry failed
     that way. Stamp `lastSyncedAt` and release the claim.
   - `onApplicationBootstrap` releases every `music:playlist:*` claim.
8. **`music-playlists.service.ts`.**
   - `import(url, userId)`:
     1. gate, parse the reference and read the embed **before** any write;
     2. upsert the playlist by (`userId`, `spotifyId`) and replace its entries in one transaction;
     3. set `SYNCING` and `void run(id)`.

     An existing playlist takes the same path, which is REQ-12's "returns the existing and runs a
     Sync".
   - `sync(id, userId)` works the same over an owned playlist. When the claim is held, it returns the
     playlist unchanged (NFR-4). On a read failure, it writes `FAILED` + key and leaves the entries
     alone (AC-7).
   - Replacing entries carries each entry's `errorKey` over by `spotifyTrackId`, so an unmatched
     reason survives until the run retries it.
   - `remove(id, userId)` deletes the playlist row (entries cascade) and touches nothing else.
   - `list(userId)` and `get(id, userId)`:
     - `get` returns `null` for a non-owner;
     - when the playlist is `SYNCING` and its claim is free, `get` calls `void run(id)` (NFR-4
       resume);
     - the counts are computed per query.
   - `setEntryTrack(playlistId, position, spotifyTrackId, trackId, userId)`:
     1. require an owned playlist, then an entry at `position` whose `spotifyTrackId` matches (else
        `playlist_entry_not_found`), then a `trackId` whose album is the caller's (else
        `not_available`);
     2. upsert `SpotifyTrackMatch` with `chosenByUser: true`;
     3. delete the caller's removal mark for that Spotify track, clear the entry's `errorKey`, and
        call `acquireTrack`.
   - `restoreEntry(...)` runs the same guards, deletes the mark, and runs step 7's per-entry body for
     that one entry, synchronously.
   - `projectEntry` derives `match`, `track`, `album`, `lastError`, `matchChosenByUser` and
     `removedFromLibrary`.
9. **Removal marks.**
   - `markRemovedForCaller(tx, userId, albumIds)` inserts, with `skipDuplicates`, one
     `UserMusicPlaylistRemoval` per distinct `spotifyTrackId` that meets both conditions:
     - it is in **that user's** playlist entries;
     - its `SpotifyTrackMatch.trackId` belongs to one of `albumIds`.
   - `removeAlbum` calls it with `[id]` as the first statement of its transaction.
   - `removeArtist` calls it with the caller's album ids of that artist, also first.
10. **Resolver and entities.** Write the SDL exactly as `../spec.md`, including `spotifyTrackId` on
    both entry mutations. `musicPlaylists` leaves `entries: []`, and `musicPlaylist` resolves them
    in one batched query (entries, then matches, tracks and albums by `in`, with no N+1).
11. **Docs.** Add the `CLAUDE.md` module-map entries.

## Decisions taken here that the spec left open

- **When a removal mark stops applying.** It is ignored when the caller owns the matched album
  again, for example after re-adding it by hand with `addMusicAlbum`. The run then proceeds normally
  and deletes the stale mark. `removedFromLibrary` is true only while the mark exists **and** the
  caller does not own the matched album. This keeps `125`'s `addMusicAlbum` untouched.
- **Which artist is sent to MusicBrainz.** The query sends the first `, `-segment of the artist
  line. Scoring uses the better of the whole line and that segment.
- **No queue.** This is an in-process detached run, like `125`'s discography fetch. BullMQ would add
  a consumer for work that is entirely `api`-internal.

## Contract obligations

`api` exposes exactly `../spec.md` § GraphQL Contract Delta, including:

- the two extra fields `matchChosenByUser` and `removedFromLibrary`;
- `spotifyTrackId` on both entry mutations.

The error table is binding: every condition there throws its key through `i18nError`, or is stored
as that key on the entry or the playlist. A `null` from `musicPlaylist` for a non-owner, never an
exception. A refused read leaves no row (AC-5 to AC-7). The delta is read-only. If it is wrong, stop
and report.

## Tests

Each suite opens with the Article IX header naming the failure it defends against. Write the cases
by fault injection.

- `src/clients/spotify-embed/parse.spec.ts` defends against Spotify changing the page and the import
  "succeeding" with zero or blank entries. It runs on a saved real page (checked in under
  `testing/fixtures/`, trimmed to 3 entries plus the 100-entry count case) and mutated copies: the
  blob removed, `entity.type` changed, `trackList` renamed, an entry without `uri`, an entry with
  `subtitle: ""`. Each must throw and name its field.
- `src/clients/spotify-embed/playlist-reference.spec.ts` defends against an album link being read
  as a playlist id and importing garbage. It covers every REQ-1 form plus the refused kinds.
- `src/music-playlists/recording-match.spec.ts` defends against a wrong installation-wide match.
  Cases:
  - a live recording against a studio entry is refused, and the reverse;
  - a duration outside tolerance is refused;
  - a comma-in-name artist matches;
  - `Official` Album outranks a Single and a Compilation;
  - an earlier date wins a tie;
  - the in-edition match prefers the recording id over the title.
- `src/music-playlists/music-playlists.service.spec.ts` (over the extended music fake) defends
  against stuck or misapplied state. Cases:
  - a failed read writes no row on import and keeps the entries on Sync;
  - a second Sync while the claim is held starts nothing;
  - a shared match is reused with no `searchRecordings` call;
  - an automatic match never overwrites `chosenByUser`;
  - a correction with a stale `spotifyTrackId` is refused and changes nothing;
  - a correction with a non-owned `trackId` is refused;
  - a marked entry is skipped by a run, and restored by `restoreEntry`;
  - `type_disabled` mid-run stops the run and writes `FAILED`;
  - one entry's `catalog_unavailable` does not stop the next.
- `src/music/music-library.service.spec.ts` (extended) defends against REQ-10b being silently
  broken. Cases:
  - `removeAlbum` writes marks for the caller only;
  - marks are written before the last-owner delete cascades the match away;
  - `removeArtist` marks every album of the caller.
- `searchRecordings`: one case in the existing `clients/musicbrainz/client.spec.ts` shows it passes
  through the gate (start spacing) and maps a 400 to `[]`. The mapper is otherwise plain field
  copying and is not owed more.
- Not owed: the resolver (decorators plus delegation) and the module wiring.

## Done when

```bash
bin/npm api run prisma:migrate
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/npm api run lint
bin/comments api
```

All of these pass, `src/schema.gql` regenerated on boot matches `../spec.md`'s SDL, and
`git status services/api/prisma/` shows both `schema.prisma` and the new migration (Article III).

## 0.2.0 — Album and track links

The slice above is implemented and stays as it is. This section is `api`'s whole brief for the
amendment: REQ-1, REQ-15 to REQ-17, NFR-2, `importSpotifyLink` and its two types, the new key and
the copy change. Read `../plan.md` § 0.2.0 first.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/clients/spotify-embed/playlist-reference.ts` | Modified | A `parseSpotifyReference(input) → { kind: 'playlist' \| 'album' \| 'track', id } \| null` over REQ-1's forms (`https`, `open.spotify.com`, optional `intl-<locale>/`, query string ignored, plus `spotify:<kind>:<id>`). `parsePlaylistReference`/`requirePlaylistReference` keep their behaviour (playlist only) and become thin wrappers over it. |
| `src/clients/spotify-embed/parse.ts` | Modified | Two more pure parsers, `parseEmbedAlbum` (entity `type: 'album'`: `name`, `subtitle` as the artist line, `trackList` entries as today) and `parseEmbedTrack` (entity `type: 'track'`: `title`, `artists[].name` joined with `", "`, optional `duration`, the id from `uri`). Same `EmbedShapeError`/`EmbedNotFoundError`, same 404 and `isPlayable === false` handling. The existing playlist parser is untouched. |
| `src/clients/spotify-embed/client.ts` | Modified | `album(id)` and `track(id)`: the same request helper as `playlist(id)`, different path, same headers and error mapping. |
| `src/clients/musicbrainz/client.ts` | Modified | `searchAlbumReleaseGroups(title, artist)`: `releasegroup:"<t>" AND artist:"<a>"`, `limit=25`, through `request(..., 'empty')` like `searchRecordings`, mapped with the existing `mapReleaseGroup`. The free-text `searchReleaseGroups` used by `125` is untouched. |
| `src/music-playlists/recording-match.ts` | Modified | `chooseAlbumReleaseGroup(spotify: { name, artistLine }, candidates: MbReleaseGroup[])`: REQ-15's qualify rule and REQ-4's order from step 2. `ALBUM_VERSION_MARKERS` (`deluxe`, `remaster`, `remastered`, `anniversary`, `edition`) beside the copied `VERSION_MARKERS`, used only by this function. |
| `src/music-playlists/spotify-track-resolver.ts` | New | The per-track core lifted out of `PlaylistRunService.processEntryUnguarded`: `resolve(userId, track)` → shared match or recording search, `addAlbum`, `matchInEdition`, `recordMatch`, `acquireTrack`; returns `{ trackId, albumId }` or throws `i18nError` with `playlist_no_match`/`playlist_track_not_in_album` (and lets `catalog_unavailable`/`type_disabled` through). No entry rows, no marks. |
| `src/music-playlists/playlist-run.service.ts` | Modified | `processEntryUnguarded` keeps the mark check and the entry-key writes and delegates the rest to `SpotifyTrackResolver`. Behaviour identical. |
| `src/music-playlists/spotify-link.service.ts` | New | `import(url, userId)`: `assertMusicEnabled`, parse (`playlist_url_invalid`), then by kind — playlist → `MusicPlaylistsService.import`; album → `SpotifyEmbedClient.album`, `searchAlbumReleaseGroups(baseTitle(name), primaryArtist(artistLine))`, `chooseAlbumReleaseGroup` (none → `spotify_album_no_match` with `{ artist, name }`), `addAlbum`, `acquireAlbum`; track → `SpotifyEmbedClient.track`, delete the caller's `UserMusicPlaylistRemoval` for it, `SpotifyTrackResolver.resolve` (a no-match key rethrown with `{ artist, name }`). |
| `src/music-playlists/entities/spotify-link-import.entity.ts` | New | `SpotifyLinkKind` (`registerEnumType`) and `SpotifyLinkImport`, reusing the existing `MusicPlaylist`, `MusicAlbum` and `MusicTrack` object types. |
| `src/music-playlists/music-playlists.resolver.ts` | Modified | `importSpotifyLink(url)`. |
| `src/music-playlists/music-playlists.module.ts` | Modified | Provide the two new services. |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `MUSIC_SPOTIFY_ALBUM_NO_MATCH`; the English copy of `playlist_url_invalid`/`playlist_not_found`/`playlist_unavailable` now speaks of a link. |
| `CLAUDE.md` | Modified | The `music-playlists/` and `clients/spotify-embed/` entries gain the 0.2.0 sentences. |

### Existing code to reuse

- `MusicRegistrationService.addAlbum` and `MusicAcquisitionService.acquireAlbum`/`acquireTrack`,
  unchanged. `acquireAlbum` is exactly "Download album" (REQ-15) and is idempotent.
- `recording-match.ts`'s `baseTitle`, `primaryArtist`, `normalizeTitle`, `normalizeArtist`,
  `qualifies`, `matchInEdition` and the REQ-4 ordering inside `chooseReleaseGroup`. Factor the
  type-and-date ordering so `chooseReleaseGroup` and `chooseAlbumReleaseGroup` share it instead of
  copying it.
- `MusicBrainzClient.request(..., 'empty')` and `mapReleaseGroup` (`MbReleaseGroup` already carries
  `primaryType`, `secondaryTypes`, `firstReleaseDate`, `artistName`).
- `i18nError.notFound(key, params)` for the two no-match keys with params.
- `MusicPlaylistsService.import` for the playlist branch; do not duplicate its claim or its sync.
- The recorded-answer style of `testing/recording-corpus/` for the release-group fixtures.

### Steps

1. Reference parser and its tests: every accepted form for the three kinds; artist, show, episode,
   `http:`, another host and a 21-char id refused.
2. Embed parsers with saved album and track pages as fixtures (Neon Airlines, Follow the Cipher, one
   track), plus mutated copies (entity type swapped, `artists` missing, `trackList` missing on an
   album).
3. `searchAlbumReleaseGroups` and `chooseAlbumReleaseGroup` with recorded MusicBrainz answers.
4. Lift `SpotifyTrackResolver` out of the run; the existing run specs and the corpus spec must pass
   untouched.
5. `SpotifyLinkService`, the entity and the resolver; key and copy.
6. `CLAUDE.md`.

### Tests (Article IX)

- **Reference parser** — defends against accepting an artist link or a non-Spotify host. Fault
  injection: drop the kind allow-list and the artist case must fail.
- **Album/track embed parsers** — defends against a silent empty import when Spotify changes the
  page. Each mutated fixture throws `EmbedShapeError` naming the field.
- **`chooseAlbumReleaseGroup`** — defends against downloading the wrong album. Cases: the two example
  albums pick the right group; a deluxe group is not chosen for a plain Spotify album and vice
  versa; a namesake artist is refused; no qualifying group → `null`. Fault injection: remove the
  marker check, then the artist check.
- **`SpotifyLinkService`** over `music-prisma.fake.ts` — album: `addAlbum` and `acquireAlbum` called
  once, no playlist row written, no-match throws the key with `{ artist, name }` and writes nothing;
  track: the caller's mark is deleted and another user's is not, a shared match skips the recording
  search; `importMusicPlaylist` still refuses an album link.
- **Run regression** — the existing `playlist-run`/`music-playlists` specs and the corpus spec stay
  green after the lift, which is the proof the refactor changed nothing.

### Done when

```bash
bin/cli api npx --no -- tsc --noEmit -p tsconfig.json
bin/npm api test
bin/comments api
```

all pass, and `git diff services/api/src/schema.gql` shows exactly `SpotifyLinkKind`,
`SpotifyLinkImport` and `Mutation.importSpotifyLink`. Never use `bin/npm api run lint` as a gate:
it rewrites the whole tree.
