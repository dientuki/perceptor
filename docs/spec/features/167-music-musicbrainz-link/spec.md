---
title: Music Album MusicBrainz Link
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-14
last_updated: 2026-12-14
status: Approved
services: [api, web]
---

# SPEC: Music Album MusicBrainz Link (`spec.md`)

## Context & Goal

Since `142`, an Apple Music or Spotify album is enriched from MusicBrainz: `api`'s
`music-enrichment.service.ts` looks for a release group of the album's artist with a matching title,
then (`142` 0.7.0) for a release whose own title matches, and in both cases the artist must match.
When the catalog's artist is not the one MusicBrainz credits, no match is possible. Album 4102,
*Command & Conquer: Red Alert 3 (Original Soundtrack)*, is the case that prompted this spec. Spotify
credits it to "EA Games Soundtrack", and MusicBrainz credits the composers. The search ran, logged
`no single MusicBrainz release matches`, and the album has no release group. Its files are filed
with no MusicBrainz tag (`140`), and it has no MusicBrainz editions (`148`). `148`'s "Volver a buscar
en MusicBrainz" (`reenrichMusicAlbum`) cannot help, because it runs the same search again.

The user already knows the answer: the album's page on MusicBrainz. This feature lets any owner give
it. The enrichment code already has a "known release group" path (`150` REQ-14, fed by a recorded
MusicBrainz alias). On that path no artist or title search runs, and only the track count and
durations are compared. A link supplied by hand becomes that known group.

No new button is added; the album page already has many. "Volver a buscar en MusicBrainz" opens a
dialog with a single field holding the album's current MusicBrainz link, whether it was found
automatically or pasted. Confirming searches that release group. Emptying the field asks for
`148`'s automatic search, exactly as the button does today. The pipeline stage is "Register title in
DB" (music enrichment); filing (`128`, `157`) only reads the result.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Dialog instead of a direct search)**: On an `ITUNES` or `SPOTIFY` album, "Volver a
      buscar en MusicBrainz" must open a dialog instead of searching at once.
      - The dialog has one text field, "Link de MusicBrainz", and Buscar and Cancelar buttons.
      - The field starts with `https://musicbrainz.org/release-group/<mbid>` when the album has a
        release group (`MusicAlbum.mbid`), however it was found, and empty when it has none.
      - A hint under the field says that emptying it searches automatically.
      - Cancelar closes the dialog and changes nothing.
      - While the search runs, Buscar is disabled. An error is shown inside the dialog, which stays
        open. On success the dialog closes and the page shows the album as it now stands, with
        `148` REQ-9's suggestion to use "Actualizar etiquetas" when the album has filed tracks.
- [ ] **REQ-2 (Accepted links)**: A link must be a `musicbrainz.org` URL (`http` or `https`, with or
      without `www.`) whose path is `/release-group/<mbid>` or `/release/<mbid>`. Anything after the
      MBID (a further path segment, a query, a fragment) is ignored. Surrounding whitespace is
      ignored. Anything else is refused with `error.music.musicbrainz_link_invalid` and changes
      nothing. A bare MBID is not accepted, because it does not say whether it names a release or a
      release group.
- [ ] **REQ-3 (A release names its group)**: A `/release/<mbid>` link must be read as the release
      group that release belongs to. A release MusicBrainz does not know (it answers 404) is refused
      with `error.music.musicbrainz_link_not_found`. The same goes for an unknown release group.
- [ ] **REQ-4 (Search in that group only)**: With a link, the search again must run `148` REQ-8 with
      the release group fixed to the linked one.
      - No artist search, release-group title search or release title search (`142` 0.7.0) runs.
      - The release group's title and artist are not compared with the album's.
      - The album's tracks are still compared with each candidate release: every track of the
        album must pair with a release track of the same disc and position inside the duration
        window. Since 0.2.0 a release may hold more tracks than the album (an edition with
        *off vocal* or instrumental versions); one with fewer is still refused. The existing
        preferences apply (an equal track count first, then `142` REQ-17's year and country). For an
        `ITUNES` album, the barcode lookup still applies.
      - The extra release tracks are ignored: the album keeps its own tracklist.
      - Choosing which release of the group to use is unchanged, even when the link named a
        release (REQ-3 only finds the group).
- [ ] **REQ-5 (No fit is an error)**: When no release of the linked group fits the album's tracks
      (REQ-4: every album track paired, extras on the release allowed), it
      must answer `error.music.musicbrainz_link_no_match` and change nothing. The album keeps its
      previous release group, release, track ids and genres. This is the deliberate opposite of
      `148` REQ-8's "no match is not an error": with a link the user named a group, and saying
      nothing would read as success.
- [ ] **REQ-6 (Another album's group)**: When the linked release group already belongs to another
      album (as `MusicAlbum.mbid` or as a `150` alias of another album), it must answer
      `error.music.musicbrainz_link_taken` and change nothing. The two albums are never merged here.
- [ ] **REQ-7 (Empty field)**: With no link (the argument absent, null or only whitespace), the
      search again must be exactly `148` REQ-8 as it is today, including `150` REQ-14's recorded
      alias.
- [ ] **REQ-8 (What a match writes)**: A match through a link must write exactly what a `148` REQ-8
      match writes: the release group and release, the tracks' recording ids and disambiguations,
      the genres (`148` REQ-7), the editions union (`148`) and the compilation's track artists
      (`154` REQ-12). It must not link the album's artist to the release's MusicBrainz artist
      (`142` REQ-20). The user vouched for this album, not for its artist, and in the case that
      prompted this spec the two are different people.
- [ ] **REQ-9 (Guards unchanged)**: Ownership, the `ITUNES`/`SPOTIFY` restriction, the selected
      MusicBrainz edition (`enrichment_not_applicable`), the one-search-at-a-time claim
      (`enrichment_in_progress`) and MusicBrainz or Apple being unreachable answer as `148` defines,
      with or without a link. Each is checked before REQ-2's validation costs a MusicBrainz request,
      except that REQ-2's syntax check runs first because it costs nothing.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (MusicBrainz load)**: Every request goes through the existing MusicBrainz gate. A
      `/release-group/` link costs what a known-group search costs today. A `/release/` link adds
      one lookup. No boot pass or scheduled task is added.
- [ ] **NFR-2 (Nothing changes on failure)**: Every refusal in REQ-2, REQ-3, REQ-5 and REQ-6, and a
      MusicBrainz failure during a link search, must leave the album, its tracks, genres, editions
      and aliases exactly as they were. With a link, nothing is forgotten before a match is found.
- [ ] **NFR-3 (Existing albums)**: No existing row is rewritten by this feature. An album changes
      only when an owner confirms the dialog.

## GraphQL Contract Delta

```graphql
type Mutation {
  """
  Runs MusicBrainz enrichment again for an ITUNES or SPOTIFY album (148 REQ-8). Any owner.
  With musicBrainzUrl, only that release group is searched (167 REQ-4).
  """
  reenrichMusicAlbum(albumId: Int!, musicBrainzUrl: String): MusicAlbum!
}
```

`musicBrainzUrl` is optional and nullable, so the existing call keeps working unchanged. `web` sends
the field's text as typed, without parsing it; `api` is the only parser (REQ-2). `MusicAlbum.mbid`
already crosses the boundary and is what `web` builds the prefilled link from. No other type changes.

| Condition | GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `musicBrainzUrl` is not a `musicbrainz.org` release or release-group URL | `BadRequestException`, `error.music.musicbrainz_link_invalid` (**new**) | `Ese link no es de un álbum de MusicBrainz. Pegá el link de un release group o de un release.` |
| The linked release or release group does not exist on MusicBrainz | `BadRequestException`, `error.music.musicbrainz_link_not_found` (**new**) | `MusicBrainz no tiene ese álbum.` |
| No release of the linked group fits the album's tracks | `BadRequestException`, `error.music.musicbrainz_link_no_match` (**new**) | `Ningún release de ese álbum de MusicBrainz coincide con los temas de este álbum.` |
| The linked release group already belongs to another album | `ConflictException`, `error.music.musicbrainz_link_taken` (**new**) | `Ese álbum de MusicBrainz ya es otro álbum de la biblioteca.` |
| Not owned, wrong catalog, MusicBrainz edition selected, search in progress, MusicBrainz or Apple unreachable | `148`'s keys, unchanged | their existing messages |

What `web` does with them: every error is shown inline inside the dialog, which stays open with the
field as typed, so the user can correct the link. On `enrichment_in_progress`, the page also
refreshes, as the button does today. The four new keys get `en` and `es` copy in
`services/web/messages/`.

## Data Model Changes

None. The pasted link is not stored as such: a match stores its release group in `MusicAlbum.mbid`,
which is what the dialog shows next time (REQ-1).

## Acceptance Criteria

- [ ] **AC-1**: Given album 4102 with no release group, when an owner opens "Volver a buscar en
      MusicBrainz", then the dialog opens with an empty field and nothing has been searched yet.
- [ ] **AC-2**: Given album 4102, when the owner pastes the MusicBrainz release-group link of the
      *Red Alert 3* soundtrack and confirms, then the album page shows a release group, MusicBrainz
      editions in the edition modal, and the retag suggestion if any track is filed. The api log
      has no `no single MusicBrainz release matches` line for that search.
- [ ] **AC-3**: After AC-2, reopening the dialog shows that release group's link in the field.
      Confirming without editing it searches only that group and keeps the match.
- [ ] **AC-4**: After AC-2, `bin/mysql -e "select id, name from music_artists where id = 199"` and
      the artist's catalog links are unchanged: no MusicBrainz link was added to
      "EA Games Soundtrack" (REQ-8).
- [ ] **AC-5 (failure)**: Given album 4102 matched as in AC-2, when the owner pastes the
      release-group link of an unrelated 10-track album and confirms, then the dialog shows
      `Ningún release de ese álbum de MusicBrainz coincide con los temas de este álbum.` and stays
      open. After a reload, the album still shows the AC-2 release group and editions.
- [x] **AC-6 (failure)**: Pasting `https://open.spotify.com/album/5TxjcMSN3NclQgjNcCRaI3`, or
      `hola`, shows the `musicbrainz_link_invalid` message and changes nothing. A
      `musicbrainz.org/release-group/<mbid>` with a well-formed but unknown MBID shows the
      `musicbrainz_link_not_found` message.
- [x] **AC-7 (failure)**: Pasting the release-group link that another registered album already
      holds as `mbid` shows the `musicbrainz_link_taken` message, and neither album changes.
- [ ] **AC-8**: Pasting a `/release/<mbid>` link of one release of the *Red Alert 3* soundtrack
      gives the same result as AC-2.
- [ ] **AC-9**: Emptying the field and confirming behaves exactly like today's button: on album
      4102 before AC-2, it logs `no single MusicBrainz release matches` and the album comes back
      without a release group, with no error shown.
- [x] **AC-11 (0.2.0)**: Given an album with 2 tracks (`Colorless Wind`, id 990082 on the dev
      stack) whose group holds releases of 4 tracks (the two plus their *off vocal* versions),
      when the owner pastes its release-group link, then the match succeeds: the album shows its
      release group and its own 2 tracks, with no error. Pasting the link of a group whose only
      releases have fewer tracks than the album answers `musicbrainz_link_no_match`.
- [ ] **AC-10**: The api unit suite covers REQ-2's accepted and refused forms, REQ-5's "nothing
      changes" (a stored match survives a no-fit link) and REQ-8's "artist not linked", REQ-4's
      "extra release tracks allowed, fewer refused", each verified to fail when its rule is removed.

## Out of Scope

- **Discogs links.** Since `150`, Discogs feeds no discography and gives no tags or editions; a
  Discogs match would change nothing the user sees.
- **Merging two albums.** A link to another album's group is refused (REQ-6). Folding two albums
  is `150`'s territory and moves owners, files and downloads.
- **Choosing a specific release from the link.** A `/release/` link only names the group. The
  release is chosen as today, and picking a different one is `148`'s edition modal.
- **Forcing a match that does not fit.** The match feeds the filed tags, so a group whose tracks do
  not pair with the album's is refused rather than trusted.
- **Removing a match without a search.** There is no "unmatch" action. An empty field runs the
  automatic search, which may find the same group again.
- **Rewriting the tags of filed tracks.** As in `148`, that stays `144`'s "Actualizar etiquetas".
- **Artists.** Linking an artist to MusicBrainz by hand is a different feature.
