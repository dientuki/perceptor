---
title: Music Album MusicBrainz Link — api slice
service: api
last_updated: 2026-12-14
status: Approved
---

# PLAN: Music Album MusicBrainz Link — `api` (`api/plan.md`)

## Scope

`api` adds the optional `musicBrainzUrl` argument to `reenrichMusicAlbum`, parses it, resolves it
to a release group, and runs `148`'s search again restricted to that group, with the four new error
keys. It does not build the prefilled link or show anything: `web` does that from the existing
`MusicAlbum.mbid`. No Prisma change.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/src/music/catalog/musicbrainz-link.ts` | New | Pure parser: text → `{ kind, mbid }`, `null` for blank, throws `musicbrainz_link_invalid` |
| `services/api/src/music/catalog/musicbrainz-link.spec.ts` | New | REQ-2's accepted and refused forms |
| `services/api/src/music/music.resolver.ts` | Modified | `reenrichMusicAlbum` takes `musicBrainzUrl: String` (nullable), description per the delta |
| `services/api/src/music/music-library.service.ts` | Modified | `reenrichAlbum(albumId, userId, musicBrainzUrl?)`: parse first, then ownership, then enrichment |
| `services/api/src/music/music-enrichment.service.ts` | Modified | `reenrich(albumId, link?)`; the link branch in `reenrichClaimed`; group resolution and taken check |
| `services/api/src/music/music-enrichment.service.spec.ts` | Modified | The link cases (Tests below) |
| `services/api/src/i18n/error-keys.ts` | Modified | `MUSIC_MUSICBRAINZ_LINK_INVALID`, `_NOT_FOUND`, `_NO_MATCH`, `_TAKEN` |
| `services/api/src/i18n/messages.en.ts` | Modified | English renderings of the four keys |
| `services/api/src/schema.gql` | Regenerated on boot | Never hand-edited |

## Existing code to reuse

- `clients/musicbrainz/client.ts`'s `isMbid`: the MBID check inside the parser. Do not write a
  second UUID regex.
- `MusicBrainzClient.releaseGroup(mbid)` and `.release(mbid)` (`release` returns `releaseGroupMbid`):
  resolving the link. A not-found from either is `isCatalogNotFound`, which the link path maps to
  `musicbrainz_link_not_found`. Any other failure keeps today's mapping (`catalog_unavailable`).
- `MusicEnrichmentService.findMusicBrainz(album, enabled, knownGroupMbid)` and its `titleKnown`
  behaviour: the whole of REQ-4. `knownGroup()` re-looks-up the group through `orNull`. Let the link
  path hand over the group it already resolved (for example an optional pre-fetched group
  parameter), so a `/release-group/` link costs no extra request (NFR-1).
- `reenrich`'s claim (`enrichClaimKey`, `ENRICH_CLAIM_TTL_SECONDS`, `enrichment_in_progress`) and
  `reenrichClaimed`'s guards (`enrichment_unsupported`, `enrichment_not_applicable`): unchanged,
  shared by both paths (REQ-9).
- `replaceMatch`, `trackArtists.link`, `record`: the match writes (REQ-8). They are unchanged.
- `isUniqueViolation`: already caught after `replaceMatch`. The link path maps it to `_taken`.
- `i18nError.badRequest` / `.conflict` with keys from `error-keys.ts`, English text in
  `messages.en.ts`.
- `MusicLibraryService.ownedAlbum`: the ownership check, as `reenrichAlbum` already does.

## Steps

1. Add the four keys and their English messages.
2. Write `musicbrainz-link.ts`:
   - Blank (absent, empty or whitespace only) returns `null`.
   - Trims the text and parses it with `URL`. It accepts `http`/`https`, host `musicbrainz.org` or
     `www.musicbrainz.org`, and a path whose first segment is `release-group` or `release` and
     whose second segment passes `isMbid`. Any later segment, query or fragment is ignored.
   - Everything else, a bare MBID included, throws `musicbrainz_link_invalid`.
   - Lowercase the MBID.
3. In `MusicLibraryService.reenrichAlbum`, parse the argument **before** `ownedAlbum` (REQ-9: the
   syntax check is free and runs first), then pass the parsed link to `enrichment.reenrich`.
4. In `MusicEnrichmentService`, extend `reenrich`/`reenrichClaimed` with the optional link. With no
   link, the code path must be byte-for-byte today's (REQ-7). With a link, after the existing source
   and edition guards:
   1. Resolve the group: a release-group link with `releaseGroup(mbid)`, and a release link with
      `release(mbid)`, then that release's group. Not-found throws `musicbrainz_link_not_found`.
   2. Taken check: another album (`id` not this one) holding that group as `mbid`, or a
      `MusicAlbumAlias` with `source: MUSICBRAINZ, sourceId: group` whose `albumId` is not this one,
      throws `musicbrainz_link_taken`. Nothing has been written yet.
   3. `findMusicBrainz(album, enabled, group)`, with `album.mbid` nulled as today.
   4. No release found: if `appleFailed`, keep today's `catalog_source_unavailable`. Otherwise
      throw `musicbrainz_link_no_match`. **Do not call `replaceMatch`.**
   5. Read Apple's genre as today. Call `replaceMatch`. A `isUniqueViolation` there throws
      `musicbrainz_link_taken` (the race after step 2). Do not retry with `null`.
   6. `trackArtists.link`, `record`, as today. **Skip** `catalogLinks.linkMatchedRelease`.
4a. (spec 0.2.0, REQ-4) Allow extra release tracks on the link path only. Add an option to
   `catalog/musicbrainz-release-match.ts`'s `chooseRelease` (for example `allowExtraTracks`),
   which relaxes `release.tracks.length === album.tracks.length` to `>=`; `matchTracks` still has to
   pair every album track by disc and position inside the duration window. `findMusicBrainz` passes
   it only when a link was given, and the barcode/known-group paths keep today's behavior otherwise.
   Check that `replaceMatch` and everything downstream (track ids, credits, genres, editions) cope
   with a release that has more tracks than the album: the album keeps its own tracklist and the
   extra release tracks are ignored.
5. Resolver: add `@Args('musicBrainzUrl', { type: () => String, nullable: true })` and update the
   description to the delta's text. `assertMusicEnabled` stays first.
6. Boot the dev stack once, so `schema.gql` regenerates, and check its diff is exactly the delta.

## Contract obligations

Expose exactly `reenrichMusicAlbum(albumId: Int!, musicBrainzUrl: String): MusicAlbum!`, with the
four new keys and their exception classes as listed in `../spec.md` § GraphQL Contract Delta.
`musicbrainz_link_taken` is a `ConflictException`; the other three are `BadRequestException`. An
absent, `null`, `""` or whitespace-only argument must behave exactly as the call does today. The
delta is read-only: if it is wrong, stop and report.

## Tests

Article IX applies to every case below, because each failure would otherwise be silent. Verify each
one fails when its rule is removed.

- `music/catalog/musicbrainz-link.spec.ts`: accepts `https`/`http`, `www.`, a trailing segment,
  query and fragment, and surrounding whitespace, for both kinds. Returns `null` for `""` and
  `"  "`. Refuses a bare MBID, a Spotify URL, `musicbrainz.org/artist/<mbid>`, a malformed MBID and
  another host.
- `music/music-enrichment.service.spec.ts`, with the existing fakes:
  - **No fit keeps the match (REQ-5, NFR-2).** A stored match survives a no-fit link: `mbid`,
    `editionMbid`, the track recording ids and the genres are unchanged, and the call throws
    `_no_match`. This defends against the silent "forget then fail".
  - **Taken (REQ-6).** A group held by another album as `mbid`, or as an alias, throws `_taken`
    with no write. The album's own current group is **not** taken (AC-3).
  - **Unique violation (REQ-6).** A unique violation from `replaceMatch` on the link path throws
    `_taken` and leaves the match. It is not retried with `null`.
  - **Artist not linked (REQ-8).** A successful link match does not call `linkMatchedRelease`.
  - **Release link (REQ-3).** A release link searches that release's group.
  - **Not found (REQ-3).** An unknown group or release throws `_not_found`, not `_no_match`.
  - **Search scope (REQ-4).** A link match runs no artist, release-group title or release title
    search. Assert that the MusicBrainz fake's search methods are not called.
  - **No link (REQ-7).** No link behaves as before. The existing `148` cases keep passing unchanged.

The resolver's argument wiring needs no test of its own: a wrong name or type fails the AC-2 manual
pass loudly.

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test -- music
bin/npm api run lint
bin/comments api
git diff services/api/src/schema.gql
```

The typecheck shows 0 errors and the suites are green. The `schema.gql` diff is only the
`reenrichMusicAlbum` line and its description.
