---
title: Music Album MusicBrainz Link — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-14
status: Approved
---

# PLAN: Music Album MusicBrainz Link (`plan.md`)

## Approach

The feature adds one optional argument to an existing mutation and one dialog in front of an
existing button. No new search code is written.

**Reuse the known-group path.** `MusicEnrichmentService.findMusicBrainz`
(`services/api/src/music/music-enrichment.service.ts`) already takes a `knownGroupMbid`. When it is
set, `titleKnown` is true: the title and artist searches are skipped, `chooseRelease`
(`music/catalog/musicbrainz-release-match.ts`) stops comparing titles but still requires every
album track to pair inside the duration window, and `142` 0.7.0's release title search is skipped.
That is exactly REQ-4. Today the path is fed by `150`'s recorded alias (`knownGroupOf`). The link
becomes another source of that same value.

**Fork inside `reenrich`, not beside it.** `reenrich(albumId)` owns the Redis claim
(`enrichClaimKey`), and `reenrichClaimed` owns the source and edition guards, Apple's genre read,
`replaceMatch`, `trackArtists.link`, `record` and the `142` REQ-20 artist link. A sibling method
would copy all of that. Instead, `reenrich` takes an optional resolved link, and `reenrichClaimed`
branches only where the link changes the outcome:

- the known group comes from the link instead of `knownGroupOf`;
- no release found throws `musicbrainz_link_no_match` **before** `replaceMatch` runs, so nothing is
  forgotten (today's path calls `replaceMatch(…, null)`, which clears the match; REQ-5, NFR-2);
- a unique violation from `replaceMatch` throws `musicbrainz_link_taken` instead of retrying with
  `null` (REQ-6);
- `catalogLinks.linkMatchedRelease` is not called (REQ-8).

**Parse once, in `api`.** A pure parser turns the text into `{ kind: 'release' | 'release-group',
mbid }` or null (blank) or throws `musicbrainz_link_invalid`. It reuses `isMbid` from
`clients/musicbrainz/client.ts`. `web` sends the field as typed and never parses it, so the two
services cannot disagree on what a valid link is.

**Prefill from `mbid`, store nothing.** `MusicAlbum.mbid` is already on the wire and already in
`web`'s album type. The dialog builds `https://musicbrainz.org/release-group/<mbid>` from it, which
is what makes "the link stays until you clear it" true without a column (spec § Data Model Changes).

The alternative considered was a sibling mutation (`linkMusicAlbumMusicBrainz`). It was rejected:
the guards, claim, errors and return value are identical, and the dialog's empty-field case would
have to call a different mutation than its filled case.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the argument, the parser and the four error keys `web` must translate. |
| 2 | `web` | Sends the new argument and maps the new keys. |
| 3 | orch | Adds the `167` section to `docs/spec/graphql-contract.md`. |

`web` can start in parallel with `api` once this plan is approved, because the contract is small
and frozen. It can only be verified end to end after `api` is running with the new schema.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will be tempted to change:

- **`musicBrainzUrl` is a raw string, not a parsed input.** `web` could split it into `kind` + `mbid`
  and look cleaner. It must not: `api` is the single parser (REQ-2), and a second parser in `web` is
  how a link valid in one service becomes invalid in the other.
- **An empty or whitespace-only string means "no link".** `web` may send `""` when the field is
  cleared. `api` must treat it like an absent argument (REQ-7), not as `musicbrainz_link_invalid`.
- **No fit is an error with a link, and not without one.** From inside `api` it looks inconsistent
  with `148` REQ-8. It is deliberate (REQ-5), and the empty-field path must keep returning the album
  with no error.
- **`musicbrainz_link_taken` is a `ConflictException`, the others are `BadRequestException`.**
- **The album's own current group is not "taken".** Confirming the prefilled link must search
  again, not refuse (AC-3).

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief both
services (Constitution, Article VIII).

## Migrations

None. No model, field or enum changes.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| The link path falls through to today's `replaceMatch(…, null)` on no fit | Silent: the album loses its previous match and the call still answers. The user sees an error but the stored match is gone | `api` throws before `replaceMatch`. A unit case stores a match, sends a no-fit link and asserts `mbid`, `editionMbid`, the recording ids and the genres are unchanged (AC-5, AC-10) |
| The unique-violation fallback runs on the link path | Silent: a taken group is retried with `null` and the album is unmatched | The link path rethrows as `musicbrainz_link_taken`. Unit case. The taken check also runs before searching, and the fallback only covers a race |
| `142` REQ-20 links the album artist to the release's MusicBrainz artist | Silent: "EA Games Soundtrack" gets Frank Klepacki's catalog link, and its discography (`140`) starts merging his albums | The link path skips `linkMatchedRelease`. Unit case (AC-4, AC-10) |
| The taken check counts the album itself | Confirming the prefilled link fails with `link_taken` | The check excludes the album's own id, on both `MusicAlbum.mbid` and `MusicAlbumAlias`. Unit case |
| An unknown group reads as "no fit" | `knownGroup` swallows not-found through `orNull`, so an unknown MBID gives `link_no_match` instead of `link_not_found` | The link is resolved with a lookup that lets not-found throw `musicbrainz_link_not_found`, and the resolved group is handed to the search so it is not looked up twice (NFR-1) |
| `web` parses or trims and sends `null` for a typed value | The two services disagree on a valid link | `web` sends the text as typed |
| A new key missing from one catalog | `scripts/check-messages.mjs` fails, or the raw key is shown | Keys added to both `en.json` and `es.json` in the same task |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test -- music
bin/npm api run lint
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/cli web node scripts/check-messages.mjs
bin/comments api
bin/comments web
```

Manual pass, on album 4102 (`/music/albums/4102`), which reaches every acceptance criterion:

1. Open "Volver a buscar en MusicBrainz": the field is empty (AC-1).
2. Paste `hola`, then a Spotify link: inline `musicbrainz_link_invalid`. Paste a release-group URL
   with a well-formed unknown MBID: `musicbrainz_link_not_found` (AC-6).
3. Paste the *Red Alert 3* soundtrack's release-group link: the dialog closes, and the album shows
   a release group and MusicBrainz editions (AC-2). Check artist 199 has no new MusicBrainz catalog
   link (AC-4).
4. Reopen the dialog: the field holds that link. Confirm it unchanged: the match stays (AC-3).
5. Paste an unrelated 10-track album's release-group link: `musicbrainz_link_no_match`. Reload: the
   match is unchanged (AC-5).
6. Paste the release-group link another registered album holds: `musicbrainz_link_taken`, and
   neither album changes (AC-7).
7. Paste a `/release/<mbid>` link of the soundtrack: same result as step 3 (AC-8).
8. On an album with no match, empty the field and confirm: no error, and the album comes back as
   before (AC-9).
