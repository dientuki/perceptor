---
title: Music acquisition from YouTube Music — web slice
service: web
last_updated: 2026-11-28
status: Implemented
---

# PLAN: Music acquisition from YouTube Music — `web` (`web/plan.md`)

## Scope

`web` adds every user-facing piece of the spec:
- the three acquisition triggers on the album and artist pages;
- per-track status;
- the terms-of-service notice;
- the correction dialog;
- music rows and their children in `/downloads`;
- the new admin-only **Música** settings tab, holding the YouTube cookies;
- the yt-dlp version in Settings → Environment;
- the Spanish and English copy for the new keys.

It does not decide any status, threshold or matching rule. It renders what `api` returns and calls
the operations in the spec's delta. It never calls a service-only operation (`musicTrackDownloadDetails`,
`musicServiceStarted`, `musicTrack*` reports, `musicServiceBlocked`).

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/actions/music.ts` | Modified | `acquireMusicAlbum`, `acquireMusicTrack`, `acquireMusicArtist`, `musicTrackCandidates`, `setMusicTrackYoutube`; album/track queries select the new fields |
| `src/actions/downloads.ts` | Modified | Select `musicAlbumId`, `musicAlbumTitle`, `musicArtistName`, `musicTracks { … }`; `musicTrackDownloadRetry`/`Discard` |
| `src/actions/youtube-cookies.ts` | New | `youtubeCookiesStatus`, `setYoutubeCookies`, `clearYoutubeCookies` |
| `src/actions/environment.ts` | Modified | Select `ytDlpVersion` |
| `src/components/music/AcquireAlbumButton.tsx` | New | "Descargar álbum", status and `N de M`; opens the notice first when needed |
| `src/components/music/AcquireArtistButton.tsx` | New | "Descargar todo lo que falta" on a followed artist |
| `src/components/music/TrackList.tsx` | Modified | Per-track status chip, "Descargar tema", "No es este" and the error line |
| `src/components/music/TrackCorrectionModal.tsx` | New | Candidates (thumbnail, title, channel, duration, kind, score, watch link), pick one, or paste a link |
| `src/components/music/YoutubeNoticeModal.tsx` | New | The terms-of-service notice |
| `src/lib/youtube-notice.ts` | New | The `perceptor_youtube_notice` cookie read/write, built like `lib/library-params.ts`'s `LIBRARY_DISPLAY_COOKIE` |
| `src/components/music/EditionModal.tsx` | Modified | Show `edition_locked` inline and keep the dialog open |
| `src/components/downloads/DownloadRow.tsx` | Modified | Music row: label, `N de M` from `musicTracks`, chevron over `musicTracks` |
| `src/components/downloads/MusicTrackDownloadRow.tsx` | New | Child row for a music track (sibling of `DownloadJobRow.tsx`) |
| `src/components/downloads/DiscardJobModal.tsx` | Modified or reused | Accept a music track label and call the music discard |
| `src/components/settings/MusicPanel.tsx` | New | The Música tab: cookie status, upload, replace, remove, account warning, terms notice |
| `src/components/settings/SettingsForm.tsx` | Modified | Add the `music` tab, rendered outside the `StatefulForm` like `subtitles`/`environment` |
| `src/app/(dashboard)/settings/page.tsx` | Modified | Load `youtubeCookiesStatus` |
| `src/components/settings/EnvironmentPanel.tsx` | Modified | yt-dlp version line |
| `messages/es.json`, `messages/en.json` | Modified | Copy and the eleven error keys |
| `src/app/(dashboard)/music/albums/[id]/page.tsx`, `artists/[id]/page.tsx` | Modified | Mount the buttons; pass the new fields |

## Existing code to reuse

- `src/components/downloads/DownloadRow.tsx`: the `095` chevron, `jobsProgress` (`N de M`) and the
  `DownloadJobRow` child pattern. The music child is a sibling component. **Do not map
  `musicTracks` into `jobs`**: their ids go to different mutations.
- `src/components/downloads/DownloadErrorLine.tsx`: renders a `DownloadError`. Use it for
  `MusicTrack.lastError` and `MusicTrackDownload.lastError` unchanged.
- `src/components/downloads/DeleteDownloadModal.tsx`: Delete on a music row calls the same
  `downloadDelete`. The copy differs only in naming the album.
- `src/components/subtitle-providers/SubtitleProvidersPanel.tsx` and its place in
  `SettingsForm.tsx`: a credential panel outside the `StatefulForm` with its own actions. The
  Música tab follows it.
- `src/lib/library-params.ts`: cookie name constant and read/write. The notice cookie copies it.
- `src/lib/graphql-client.ts`'s `fetchGraphQL` and the existing `errors[0].extensions.i18n.key`
  translation path.
- `src/components/music/MusicCover.tsx` for candidate thumbnails is **not** reused. It is a Cover
  Art Archive placeholder component. Use a plain `img` with the spec's `thumbnailUrl`.
- `router.refresh()` after a mutation, which `064` uses to refresh the sidebar badge. Nothing polls.
  The album page and `/downloads` refresh on load and after the user's own actions, the same as
  films.

## Steps

1. **Types and actions.** Retype the spec's new fields and operations by hand in `src/actions/`. Use
   exactly the spec's names and nullability:
   - `Download.musicTracks` is always an array;
   - `MusicTrack.status` is a `MediaStatus` string.
2. **i18n.** Add the Spanish copy from the spec's two error tables verbatim, the English
   equivalents, and the new UI strings in Rioplatense: "Descargar álbum", "Descargar tema",
   "Descargar todo lo que falta", "No es este", the notice text, and the Música tab.
3. **Notice.** `youtube-notice.ts` plus `YoutubeNoticeModal`. Every acquisition button checks the
   cookie, shows the modal when it is absent, and sets the cookie on accept before calling the
   action (REQ-15).
4. **Album page.** `AcquireAlbumButton` shows the album `status` and `downloadedTrackCount` of the
   track total. `TrackList` adds:
   - a status chip per track;
   - "Descargar tema" on a `MISSING`/`ERROR` track;
   - "No es este" on a track whose status is `DOWNLOADING`, `DOWNLOADED` or `ERROR` with a
     `youtubeVideoId` or candidates;
   - `DownloadErrorLine` for `lastError`.
5. **Correction modal.** Load `musicTrackCandidates(trackId)`. List the candidates with `selected`
   marked and `passed` shown, plus the watch link opening in a new tab. Pick a candidate, or paste a
   link → `setMusicTrackYoutube`. Show `invalid_youtube_link` and `not_matched_yet` inline and keep
   the modal open.
6. **Artist page.** `AcquireArtistButton`, only when `followed`. Its result toast says how many
   albums started. An empty list reads "No falta nada".
7. **Edition modal.** Show `edition_locked` inline.
8. **`/downloads`.** `DownloadRow` branches on `musicAlbumId != null`:
   - the label is `musicArtistName — musicAlbumTitle`;
   - progress is `N de M` over `musicTracks` with status `DOWNLOADED`;
   - the chevron opens one `MusicTrackDownloadRow` per entry, showing disc-position, title, status,
     progress, the error line, and Retry (only when `retryable`) and Discard.

   The parent keeps Play/Stop/Delete through the existing actions. A held row shows the hold reason
   (`youtube_blocked*`) from the children's `lastError`. A non-owned row is read-only, as today.
9. **Settings → Música.** Add an admin-only tab with a `music` icon (lucide `Music`), placed after
   `subtitles`. `MusicPanel` holds:
   - the status ("Configuradas el <date>", formatted with `096`'s date order, or "Sin cookies");
   - a file input that reads the `.txt` as text and calls `setYoutubeCookies`;
   - Remove → `clearYoutubeCookies`;
   - the Google-account warning and the terms notice (REQ-14, REQ-15);
   - `invalid_cookies` shown inline, keeping the previous status (spec consumer list).

   The file's content never goes in a URL, a log or local storage.
10. **Environment.** Add the yt-dlp version row. Show `—` when it is `null`.
11. **Error handling per the spec's consumer list.** Acquisition errors show as a toast and leave
    the button usable. `type_disabled` cannot normally show, because music pages 404 when music is
    off (`125`). `not_available` maps to the existing not-available rendering.

## Contract obligations

`web` consumes, from `../spec.md`:

- **User queries:** `musicTrackCandidates`, `youtubeCookiesStatus`.
- **User mutations:** `acquireMusicAlbum`, `acquireMusicTrack`, `acquireMusicArtist`,
  `setMusicTrackYoutube`, `musicTrackDownloadRetry`, `musicTrackDownloadDiscard`,
  `setYoutubeCookies`, `clearYoutubeCookies`.
- **The existing three row controls.**
- **New fields:** on `MusicTrack`, `MusicAlbum`, `Download` and `EnvironmentInfo`.

Every thrown error, and what `web` does with it:

| Key | Where | `web` does |
| :-- | :-- | :-- |
| `error.media.type_disabled` | any acquisition | toast, and the button stays |
| `error.music.not_available` | any acquisition / candidates | existing not-available rendering |
| `error.music.invalid_youtube_link` | correction | inline in the modal, modal stays open |
| `error.music.not_matched_yet` | correction | inline in the modal, modal stays open |
| `error.music.edition_locked` | edition switch | inline in the edition modal |
| `error.source.not_found` | retry / discard | toast + `router.refresh()` |
| `error.music.invalid_cookies` | Música tab | inline, previous status kept |
| `error.auth.admin_required` | Música tab | cannot happen for an admin. A toast if it does |
| `067` unwind error | remove album/artist | existing `RemoveMusicButton` handling |

Stored keys (`lastError.key`) are rendered by `DownloadErrorLine` through the catalog, and Retry is
shown only when `retryable` is true.

## Tests

Owed under Article IX:

- `src/lib/youtube-notice.test.ts`, if `web` has a test runner for `lib/`: a cookie read that
  always reads "accepted" would skip the legal notice silently. If `web` has no runner for this
  layer, record that in the report instead of adding one.

Not owed:
- The components. A wrong rendering is visible on the page, so it is not silent, and it is covered
  by the manual pass (ACs 2, 5, 6, 9, 11, 12, 19, 20, 21, 22).

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments web
```

All pass. Never run `bin/npm web run build` while the dev stack is up: it clobbers the dev `.next`.
The manual pass in `../plan.md` § Verification steps 2, 3, 6, 9 shows each screen.
