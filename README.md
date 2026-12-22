# 👁️ Perceptor

**Search a title. Get it filed in your library, already transcoded, in the language you actually
watch it in.**

Perceptor is a self-hosted media automation stack. You type a movie or a series name, it finds the
title on TMDB, finds a release through your indexers, downloads it, transcodes it to AV1 with the
audio and subtitle tracks *you* care about, files the result in your library and tells your media
server to pick it up. Music works the same way, opt-in: search an artist or an album, and the
tracks are found, downloaded, converted, tagged and filed in your music library. One
`docker compose` stack, one login, no glue scripts.

## The problem

The usual self-hosted setup is four or five separate apps stitched together: one to track what you
want, one to search indexers, one to download, one to rename, and a manual FFmpeg pass — or none at
all — when the file turns out to be a 60 GB 4K HDR remux with eleven audio tracks you can't play.
Every one of them has its own login, its own paths, its own idea of what your library looks like,
and the pieces between them are yours to maintain.

Perceptor is the whole path as a single product:

- **One login.** The app, qBittorrent's UI and Prowlarr's UI all share the same admin credentials,
  seeded from your `.env`. Additional users are created by an admin — there's no public signup.
- **One library per user.** Each user has their own films and series. A title someone else owns
  simply isn't there for you.
- **One place to configure paths.** Your download and library roots are set once; every path in the
  UI is relative to them, and container paths never leak into the interface.
- **Files that play.** The transcode isn't an afterthought bolted onto a downloader — it's the point.

## Privacy

Your library is yours: what you own, what you search for and what you watch never reaches anyone
who isn't on your own machine.

- **It runs on your hardware.** The database, the queues, the files and every log live in your
  Docker stack. There is no Perceptor cloud, no account to create and no server of the author's in
  the middle.
- **No telemetry.** Perceptor sends no usage data, crash reports or analytics anywhere, and Next.js's
  own telemetry is disabled in the image (`NEXT_TELEMETRY_DISABLED=1`).
- **Speech stays on your machine.** When the worker listens to an audio track to tell Latin American
  from European Spanish, it uses a speech model shipped inside the image and runs offline, on your
  CPU. No audio is ever uploaded anywhere.
- **Your own TMDB key.** Every installation talks to TMDB with the key you paste in Settings, so
  catalog lookups are a matter between you and TMDB — nobody aggregates them. Posters are fetched
  by your server, not by your browser.
- **No third-party assets in the browser.** Fonts are bundled at build time and served by your own
  instance, so opening a page loads nothing from anyone else. The one exception is music artwork,
  when music is enabled: artist logos and photos (fanart.tv, TheAudioDB) and Spotify playlist covers
  are loaded by your browser straight from those services.
- **No key in the image.** The published images are public, so they carry no credential at all:
  every third-party key — TMDB, OpenSubtitles, fanart.tv, TheAudioDB, Discogs — is one your administrator
  enters in Settings and is stored in your own database.
- **What does leave, and to whom.** Catalog requests go to TMDB with your key; searches go to the
  indexers you configured in Prowlarr; downloads are BitTorrent, so your IP is visible to the
  swarm like any other torrent client's. If an administrator sets up subtitle search, `api` asks
  OpenSubtitles.com for the languages a file is missing, signed in with the OpenSubtitles account
  entered in Settings; it sends the title's TMDB id (plus season and episode), the languages and
  the file's OpenSubtitles hash, nothing about which user asked. If Subdivx is configured too, Spanish
  searches go to the SubX API (a third-party Subdivx gateway) with the administrator's own API key,
  sending the title's IMDb id or, failing that, its name — again nothing about which user asked.
  With music enabled, searches go to Apple Music (the public iTunes API), MusicBrainz (at most one
  request every 1.1 seconds, cached) and, only if an administrator enters a token, Discogs; covers
  come from Apple, the Cover Art Archive or Discogs, artist images are looked up by MusicBrainz id on fanart.tv
  and TheAudioDB with the administrator's keys, tracks are searched and downloaded from YouTube
  Music by the `music` container, and a pasted Spotify link is read once from Spotify's public
  embed page — no Spotify account, no OAuth. Phone sync goes directly between your server and your
  phone; Syncthing's public discovery and relay servers are off unless an administrator turns them
  on. Perceptor adds nothing else to that list.

## Security

Perceptor holds your library, your downloader and your admin login, so it is audited, not just
written carefully.

- **Three audit passes, written down.** Two static passes and one deep pass in which every finding
  had to be reproduced in a sandboxed harness before it counted. The 59 resulting drafts — each with
  the code path, what "fixed" means and an acceptance criterion that reproduces the bug first — are
  in [`docs/security/`](docs/security/README.md). None is high or critical; they are being promoted
  into feature specs and fixed one at a time.
- **Fixed so far:** qBittorrent requires an API key and no longer trusts Docker's network range
  (`104`); no credential ships in a published image (`133`, constitution Article XIII); the boot
  seed creates an administrator only on an install that has none, so renaming yourself to
  `ADMIN_USER` grants nothing (`134`); and `torrentCompleted` is accepted only from the service
  token and only for a torrent qBittorrent itself reports as finished (`135`).
- **Defaults that fail closed.** `api` refuses to boot without `JWT_SECRET`, there is no public
  signup, disabling a user revokes their live sessions immediately, and a file in the library is
  never deleted or overwritten unless you ask for it (constitution Article XII).

## Status

**Perceptor is in closed alpha.** The pipeline runs end to end for both films and series — search,
register, find a release, download, scan, transcode, file, notify and browse. Music is newer and
off by default: an administrator turns it on in Settings. Bug reports are
welcome. It has no production deployment and no users besides its author.

The published images are release candidates (`v0.1.0-rc1` through `v0.9.0-rc30`); there is no stable
release yet, so `latest` resolves to the newest release candidate rather than to a final version.

One hundred and seventy-seven feature specs (`001` through `177`) live in `docs/spec/features/`. The root `CLAUDE.md` has a
stage-by-stage table, and [Known limitations](#known-limitations) lists the rough edges.

## Stack

- **Frontend:** Next.js 16 (App Router), React 19, Tailwind CSS 4, next-intl (English/Spanish),
  tus-js-client, Biome
- **API:** NestJS 11, Apollo Server 5 with code-first GraphQL, Prisma 7, `@tus/server`, JWT auth,
  Jest
- **Worker:** Node.js 24, BullMQ, FFmpeg (SVT-AV1, Opus), MKVToolNix, ffsubsync, whisper.cpp,
  mutagen (music tags), Vitest
- **Music:** Node.js 24, BullMQ, youtubei.js (YouTube Music search), a pinned yt-dlp, Vitest
- **Data:** MariaDB 12, Redis 7 (BullMQ queues, pub/sub, search cache)
- **Infrastructure:** Docker Compose (runtime, build and dev overlays), multi-stage Dockerfiles,
  Traefik v3.7 (optional), GitHub Actions release workflow publishing to GHCR
- **Integrations:** qBittorrent (download client), Prowlarr (indexer aggregation), FlareSolverr
  (Cloudflare challenge proxy for Prowlarr), TMDB API v3 (catalog), OpenSubtitles.com
  and Subdivx through the SubX API (optional subtitle search), Jellyfin or Plex (media server, runs outside the stack);
  for music, Apple Music (iTunes), MusicBrainz, Discogs and the Cover Art Archive (catalog), fanart.tv and TheAudioDB (artist
  images), YouTube Music (source), Spotify's public embed pages (playlist import) and Syncthing
  (music to your phone)

## What it does today

### Find and add
- 🔎 **One search box for everything.** Type a title in the header — from any screen, on any
  viewport — and get films and series back in a single ranked list, without deciding first which
  one you meant.
- 📺 **Series come with their seasons and episodes**, fetched in the background when you add them.
  A scheduled sweep later fills in the titles, overviews and air dates of episodes that had none
  when you registered the series.
- 🧲 **Or paste a magnet** — for a film, a single episode, or a whole season pack — and skip the
  search entirely.
- 📤 **Or upload what you already have**, resumable, up to tens of gigabytes, straight from the
  browser: one file for a film or an episode, or a whole season's episodes at once from the season
  header, matched to their episodes by `SxxEyy` like any season pack.
- 📋 **Follow TMDB lists.** Attach any public TMDB list from **Mis listas** (`/lists`), by its id or
  its `themoviedb.org/list/…` URL, and an opt-in task brings its films and series into your library
  every six hours. It only ever adds — a title you remove later is not brought back — and it never
  downloads anything on its own.
- 🪞 **A title you already own isn't re-downloaded.** Registering something reconciles it against
  your media server first: if your media server already has the film — or some of the episodes — they come
  in as complete, not missing.
- 🎬 **Shorts are sorted for you.** A film under 40 minutes on TMDB is registered as a short and
  filed in its own library folder; you can reclassify it from its detail page.
- 🎨 **Live action, anime or CGI** is worked out from TMDB genres and keywords when a title is
  registered, and you can correct it per title. The encoder tunes itself to it.
- 🗝️ **No TMDB key yet? The home page walks you through getting one.** A fresh install shows a
  short, privacy-first tutorial instead of an empty screen, and a key TMDB rejects brings the same
  guide back with a notice.
- 🚦 **A first-step page for a fresh install.** `/first-step`, admin only, puts both setup jobs in
  one place: getting a TMDB key, and getting Prowlarr usable. It reports how many indexers are
  configured and whether Prowlarr answers at all, without ever treating "not reachable yet" as an
  error.
- 🧭 **Pick indexers without leaving Perceptor.** Settings → Torrent manager lists the configured
  indexers and an **Add indexer** dialog offers Prowlarr's own catalog, narrowed to public torrent
  trackers with film or TV categories. Prowlarr tests the site when it is added, and one that sits
  behind Cloudflare gets the FlareSolverr tag automatically. Perceptor names no tracker and keeps
  no list of its own.

### Acquire
- 🌐 **Indexer search through Prowlarr**, for a film, one specific episode or a whole season, with a
  **FlareSolverr** proxy pre-registered for Cloudflare-fronted trackers. Every row Prowlarr returns
  survives the trip: nothing is dropped for missing metadata.
- 🏆 **"Best candidates"** re-ranks the results the way an automatic picker would, so you can see
  the shortlist instead of reading release names one by one.
- 🤖 **Optional automatic acquisition.** Two daily sweeps an admin can enable pick the top-ranked
  release and attach it for you. For series, newly aired episodes are picked up on their own. For
  films, each user marks which windows they care about in `/preferences`: theatrical (2 days after
  release, any quality), digital (1 day, WEB-DL or better) and physical (5 days, UHD or remux). A
  quality floor vetoes releases below it before the best tier is chosen. Nothing is grabbed for a
  title until one of its owners turns on **Descargar automáticamente** under its poster.
- ⚡ **Repeat searches are cached** for ten minutes, so re-opening the modal doesn't hammer your
  trackers.
- ⬇️ **Downloads through qBittorrent**, each with its own save path, with live progress and speed in
  the UI and start/stop/delete from Perceptor itself. A title can race several sources at once —
  the first one to finish wins. The losers are actually cleaned up — stopped and unwound whatever
  kind of source won, torrent or upload — and marked as having lost, so they can't be restarted by
  mistake.
- 🧩 **A season pack is one row per episode, not one opaque blob.** Each file shows its own status,
  progress and encode speed, and can be retried or discarded on its own. A finished torrent stops
  seeding as soon as it completes.
- ⏸️ **Encodes can be paused.** Stop on a source that is encoding stops the encode, not the torrent;
  Play starts it again from the beginning. Nothing is thrown away meanwhile, and another release
  of the same title that finishes first is free to win.
- 🗑️ **Deleting a source deletes it everywhere.** A running encode is cancelled, its queue entries
  are withdrawn and the download is cleaned up. The finished library is never touched.
- 🔁 **Adding the same torrent twice is harmless.** Re-adding a release already attached to the
  same title is a no-op, not a second download over the first one's folder.
- 🩺 **A failed source says why, and resumes where it broke.** An errored download shows its last
  error, and Play picks it back up from the stage that failed — the file is never downloaded again.
- ♻️ **A finished title can be replaced.** A bad cut, a broken encode or the wrong language isn't a
  dead end: point a new torrent or a new upload at it and it supersedes what's there. Every way in —
  torrent, magnet, upload, for a film, an episode or a season — asks first when the title already
  holds a file, and the automatic sweeps never replace anything. The source being replaced is
  retired, not marked as an error: it keeps its history, offers only Delete, and re-adding the same
  release brings it back.
- 🔑 **No API-key copy-paste on a fresh checkout.** The installer generates Prowlarr's and
  qBittorrent's keys and each container adopts its own before boot.
- 🔒 **qBittorrent is never left open.** `api` authenticates to it with an API key, and the image no
  longer trusts Docker's whole network range — which used to open `torrent.<your domain>` with no
  login through Traefik.

### Music
Off by default; an administrator turns it on in **Settings → Música**.

- 🎵 **Artists and albums in the same search box.** `/search` shows music beside films and series,
  asking Apple Music, MusicBrainz and (with your token) Discogs at once and merging the answers,
  with artist logos and photos from fanart.tv and TheAudioDB. A source that doesn't answer is named
  instead of failing the search.
- 💿 **Follow an artist or add one album.** An artist brings its whole discography in the
  background, leaving out spoken word, interviews and audiobooks, and one record stays one album
  whatever catalog named it — just as one artist stays one artist when two catalogs spell it
  differently. A followed artist's discography is read again every month, or when you
  press **Actualizar discografía**. Apple Music is the source of truth for an album's titles, order,
  durations, date and cover, with MusicBrainz adding ids, credits and genres. The edition is
  chosen automatically (original year, the artist's country, most tracks), and an owner can switch
  it — which replaces the album, after a warning when it already holds files.
- 🆕 **New releases on the home page.** A carousel lists the upcoming and recent albums of the music
  you follow or own; tick **Descargar automáticamente** on one and an opt-in daily task downloads it
  two days after it comes out. Albums also show on the calendar.
- 🎤 **Compilations are handled as compilations.** Each track keeps its own artists, who show up
  under Artistas with an "Aparece en" group, and an owner can mark or unmark an album as one, which
  moves its folder between the compilations folder and the artist's. An album credited to *Various
  Artists* stays a compilation.
- 📻 **Paste a Spotify link.** A public playlist or track link on `/music` is read once, each entry
  matched on Apple Music, then MusicBrainz, and only that track acquired. An album link registers
  the album and opens it, so you can check the edition before downloading. No Spotify account, no
  OAuth. A match anyone corrects by hand is shared across the installation, and an album you remove
  is never brought back by a later sync.
- 🔗 **Paste a YouTube link.** The same bar takes a YouTube playlist: an official album playlist
  registers the album and opens it, any other public playlist becomes a playlist like a Spotify one,
  and each matched track keeps the playlist's own video as its source. On an album page, paste a
  playlist under a disc to replace that disc, or a single full-album video: Perceptor reads its
  chapters or description, cuts one track per segment and files them like any other.
- ▶️ **From YouTube Music, matched carefully.** The `music` container searches songs and videos,
  scores each candidate on title, artist, duration and version markers, and keeps up to five. It
  forgives how catalogs write things differently — concept-album subtitles, `Part I` against
  `Pt. 1`, a `feat.` credit, a track credited to a different artist than its album, a live recording that only the catalog notes says is live. Each
  track has one button and one window for all of it: pick another candidate, paste a YouTube link,
  search again or upload your own file. A bot check or a block holds the queue and
  retries by itself, pausing for you only if it keeps happening. An admin can upload a
  `cookies.txt`, stored encrypted and used only for age-restricted videos.
- 🧲 **Or from a torrent, a magnet or your own files.** An album or a whole discography can come
  from your indexers too, ranked by audio format (hi-res lossless first) and seeders. One torrent
  can feed several albums: files are assigned by folder, and a picker opens when that isn't clear.
  A file the automatic match left without a track can be assigned to one by hand. On an album with
  more than one disc, each disc can be uploaded on its own, leaving the other discs alone.
  An opt-in fallback tries YouTube first and fills only the gaps from a torrent. A FLAC disc image
  with a `.cue` is cut into its tracks, sample exact, without touching the image. Using any of these
  on an album you already have replaces the whole album, after a warning.
- 🎚️ **Converted downward, never up.** FLAC, Opus or MP3 V0 — an Opus or AAC source never becomes
  FLAC — or, with conversion off, only remuxed into its standard container. Stop on an album stops
  its conversions too, and Play redoes them without downloading again.
- 🏷️ **Filed and fully tagged.** Every track is filed under your music folder in one of three
  layouts, with compilations in their own folder, tagged from the catalog (credits, track and disc
  totals, genres and, when the album has them, MusicBrainz ids) and given a square cover at
  the size you choose, taken from the best source that reaches it — Apple Music's artwork first,
  then the Cover Art Archive. An album from Apple Music or Spotify waits, briefly, for its MusicBrainz
  match before its first track is filed, so the whole album carries the same ids and genres; a track filed before that match is retagged once, by itself, when it arrives. Each file also records where it came from and its source quality in
  `PERCEPTOR_*` tags. A track already in the library is adopted, never overwritten, and your media
  server is told once per album.
- ✏️ **Fix it afterwards.** Replace an album's genres or title by hand (a new title renames the
  album's folder once), upload your own square cover, edit one track's title and artists (a new
  title renames its file too), or turn Japanese titles and names into readable romaji, proposed
  for you and reviewed before saving. Point an album at the right MusicBrainz release by pasting
  its link when the automatic match picked the wrong one. Rewrite the tags and cover of what is
  already filed (**Actualizar etiquetas**), rework every cover in the library at a new size and
  JPEG quality, or **Limpiar** an album to delete the files Perceptor filed and download them again.
  Every hand edit survives later catalog reads.
- 🎼 **Mi música** (`/music`) shows your albums by artist, album or genre, with a search box, each
  album's status and an "Incompleto" badge when tracks are missing.
- 📱 **Music on your phone.** Link an Android phone running Syncthing-Fork on **Mis dispositivos**
  and press **Enviar al celu** on an artist, album or playlist. The phone gets an exact copy, with
  `.m3u8` playlists, whenever it reaches the server. Off until an administrator turns it on.

### Process
- 🎞️ **Everything to AV1** via `libsvtav1` — H.264, HEVC, VC-1, MPEG-2 and oversized AV1 alike —
  audio to Opus, and an audio track that is already Opus is copied rather than encoded twice. The
  administrator picks a **resolution ceiling** (4K, 1080p, 720p, 480p or 360p): anything
  above it is downscaled to fit, nothing is ever upscaled, and only AV1 that already fits is copied
  untouched.
- 📀 **DVDs come out right.** An interlaced source is deinterlaced (only the frames flagged as
  interlaced) before it is scaled, an SD source keeps its PAL or NTSC colour tags instead of being
  relabelled as HD, and an anamorphic picture keeps its display shape — so a MakeMKV rip ends up a
  fraction of its size, without combing or a squashed frame.
- 🌈 **HDR survives.** HDR10, Dolby Vision and HLG keep their colour tags through the encode, scaled
  or not — never flattened to SDR.
- 🗣️ **Language preferences you choose**, at three levels that merge rather than override: the
  installation default, your own account preferences, and extra languages on one specific title.
  **Audio and subtitles are chosen separately** — original audio plus Spanish subtitles is a thing
  you can actually ask for. Each title's page states which languages will *actually* be used and
  marks the ones it inherited from your account, so the answer isn't buried in three settings
  screens.
- 🌎 **Regional variants are first-class.** `es-419` and `es-ES` are different preferences, and the
  encode picks the right one instead of guessing from the track title.
- 👂 **Latino or castellano, told apart by listening.** Releases often carry two Spanish audio
  tracks with nothing in their metadata to say which is which. Opt in from `/preferences` and the
  worker transcribes three short stretches of each track with whisper.cpp, offline, and scores
  dialect markers: a clear answer picks and labels the right track, the same dub twice keeps one,
  and anything undecided keeps both as plain `Español`. The same opt-in covers subtitles, where the
  dialogue is already text: a Spanish subtitle track whose tags don't say which variant it is gets
  scored on its own words, with no transcription, and is labelled `Latino` or `Español (España)`.
- 🎙️ **Untagged audio is identified, not ignored.** When no tagged audio track is in the title's
  original language, each track with no language tag is identified by ear — whisper.cpp again,
  offline — and labelled with what it heard, so a correctly dubbed but untagged original isn't
  dropped. A track it can't decide fails the encode with a clear reason instead of guessing.
- 🌎 **Latin American tracks tagged as Latin.** A track tagged `lat` whose title says it is Latin
  American Spanish is read and written as Spanish, titled `Latino`.
- 🚪 **No original audio? Your call.** Per title, you can allow encoding a release that lacks the
  original language, keeping the allowed languages it does have.
- 🧠 **Decisions made from the container, not the filename.** Remux vs. web-grade quality comes from
  `ffprobe` metadata, so a badly named release still gets the right treatment.
- 📦 **Season packs fan out correctly**: every file is enumerated, matched to its episode by
  `SxxEyy`, and each becomes its own job — cleanup waits for the whole pack, not the first episode
  to finish.
- ☑️ **Files you deselected in qBittorrent are ignored.** A skipped file still takes its full size on
  disk, but it is never mistaken for the release.
- 💬 **You choose which subtitle formats survive.** Settings → Compression lists text formats (SRT,
  ASS, WebVTT, mov_text) and image formats (PGS, VobSub, DVB) separately. Per language, text wins
  over image; text tracks are written as SRT, image tracks are copied as-is — or keep none at all.
- 🧽 **Redundant subtitles are dropped by what they say, not only by their tags.** Commentary
  tracks go. When a language still has several text tracks, the worker reads the first fifteen
  minutes of each: it drops a hearing-impaired track that was never marked as one when a plain
  track exists, a second copy of the same translation, and a small track whose lines all appear in
  a larger one. When in doubt, it keeps the track.
- 🔤 **Track titles in their own script.** Audio and subtitle tracks are labelled `English`,
  `日本語`, `한국어` and so on, so any player shows a readable name.
- ✅ **Checked before anything is deleted.** Every encoded file is compared with its source — the
  same tracks and languages, the same length per track, and short stretches at the start, middle and
  end that must decode — before it takes its place in the library. If it fails, the download is kept,
  an older library file stays as it was, and the row says what differed. The check reads samples, not
  the whole file, and says nothing about picture quality.
- 🔕 **Compression is optional.** Turn it off from Settings and the pipeline still renames, moves
  and files the release — it just never invokes FFmpeg. Any owner can also mark one film or series
  "Do not re-encode" from its page.
- 🏷️ **Every transcoded file records where it came from.** A `title` tag for players, and a
  `PERCEPTOR` group of Matroska tags, readable in MediaInfo: the exact release path, the Perceptor
  version and the encode date, and on the video track the settings used (codec, CRF, preset, content
  kind, source and output resolution, grain, deinterlace, trims) — so "which rip is this, and how
  was it made?" is answerable months after the download was cleaned up. An embedded subtitle track
  records its provider, file name, offset and sync score the same way. Files written by earlier
  versions can be converted in place from Settings → Environment.
- 📮 **A finished encode is never lost.** If the api is restarting when the worker reports back, the
  worker keeps retrying until it's acknowledged; both outcome mutations are safe to receive twice.
- 🩹 **A crashed encode picks itself back up.** If the worker container dies mid-encode, the job is
  requeued from scratch when the worker boots again. A second crash on the same job marks it as
  failed instead of looping forever. Only one worker runs at a time: a second instance exits
  instead of resetting the first one's live encode. The slow analyses that run before an encode —
  grain, the two trims, subtitle pruning, the Spanish variant check and a Blu-ray assembly — are
  kept for 30 days, so a restart or a reboot doesn't redo them; only FFmpeg itself starts over.
- 🌾 **Film grain, detected or per title.** AV1 can strip a film's grain and resynthesize it on
  playback, which saves a lot of bits on grainy sources. Each film or series has its own On / Off /
  Inherit choice on its detail page; Inherit defers to the installation-wide setting in Settings →
  Compression, whose "on" path checks the source first — a metadata gate, then a short probe encode
  — and applies grain only when both say it pays off.
- ✂️ **Dubbing-credit tails cut off.** Optional, from Settings → Compression: a run of static
  dubbing-credit cards at the end of a file is detected and left out of the encode.
- 🎚️ **Tracks that don't end together are trimmed.** Also optional: when the video and the audio
  you keep end more than two seconds apart, the output is cut at the earlier of the two.
- 💿 **Blu-ray disc folders work.** A film downloaded as a `BDMV` structure has its playlists read,
  menus and loops dropped, and the longest one assembled into an MKV with `mkvmerge` before it is
  encoded — or just moved, with compression off.

### Enjoy
- 🗂️ **Automatic filing** into your library layout.
- 🔔 **Media server notification** — Jellyfin or Plex, opt-in from Settings, with the library
  layout (Jellyfin or Plex naming) following your choice — with the path translated
  to what your media server actually sees, plus a local index you can re-sync on demand.
- 🖥️ **Library browsing** for films and series, with a billboard home, a per-series season accordion
  and actions per episode and per season (search, import, add a torrent or a magnet).
- 📚 **Large libraries stay browsable.** `/movies`, `/shorts` and `/shows` load one page at a time,
  with a pager, a page size of 12 to 96, an all / downloaded / added filter and a switch between the
  poster grid and a list. The list shows each title's year, overview, status and the audio and
  subtitle languages on disk — for a series, only the languages every downloaded episode has, so a
  gap in three episodes out of 28 is visible. Page, filter and view live in the URL, and the view
  and page size are remembered.
- 🪟 **A title page laid out by intent.** Poster, then what you can add to it and what it's about,
  then how it's managed — refresh, remove, how it's classified and which languages apply. The
  language form opens in a modal when you want it instead of taking up the page when you don't.
- 📱 **It reads on a phone.** Every screen was gone over at 375px in both themes: no page-level
  horizontal scrolling, no text below 14px, no form field small enough to make iOS Safari zoom, and
  touch targets sized to be hit with a thumb.
- 🗓️ **Catalog data stays current on its own.** Opt-in sweeps re-sync a series' whole catalog
  (monthly while it continues, every six months once ended, so a revived series' new season
  appears) and re-read films not yet complete, tracking their theatrical, digital and physical
  release dates. They refresh only; they never download anything.
- 💬 **Fold Jellyfin's subtitles into the file.** When Jellyfin holds external `.srt` files for a
  film or an episode, for example from its OpenSubtitles plugin, an administrator can embed them
  into the `.mkv` from the detail page, with a default flag and a timing offset for each one —
  measured automatically with `ffsubsync` unless you untick **Automático** and type it yourself;
  if any subtitle fails the check, nothing is written. The
  file is remuxed next to the original, verified and swapped in one atomic rename, and only then
  are the `.srt` files deleted. Jellyfin rescans the item, so it lists each subtitle once.
- 🔍 **Missing subtitle languages can be found for you.** Once an administrator adds a subtitle
  provider in Settings → Subtítulos — OpenSubtitles.com with a username and password, Subdivx with
  an API key, or both, with one as the default and a language such as `es-419` assigned to the
  other — each user can opt in from `/preferences`: when a file is delivered without a subtitle
  language they want, Perceptor searches that language's providers in order, each with its own
  budget of attempts, directly — whatever the media server, or with none. Any owner can also press **Buscar
  subtítulos** on a film or an episode that already holds a file. At most three candidates are
  downloaded per language, multi-CD uploads are discarded before spending a download, and each
  candidate's timing is checked against the file with `ffsubsync` — framerate, offset, how much of
  the film it covers and the alignment score — before the first one that passes is embedded. A
  candidate that fails is deleted, and the title page shows the outcome of the last search, checked
  against the file as it is now: a language you embedded by hand later reads as resolved, and one a
  replacement file lost reads as missing. If you
  asked for Latin American Spanish, OpenSubtitles is asked for that variant first, and a candidate
  that turns out to be the other one is rejected and the next one tried.
- 📤 **Bring your own `.srt`.** Any owner can upload subtitle files to a film or an episode that
  already holds a file. The charset is normalized to UTF-8, and each file gets its language, the
  forced and default flags, whether it replaces that language's existing tracks, and an offset —
  typed, or measured with `ffsubsync` when **Automático** is ticked. They are embedded through the
  same verified remux as everything else.
- 🔁 **Replace a subtitle that's there but wrong.** The manual search dialog, **Buscar y reemplazar
  subtítulos**, lists every language you want that the file already holds, each unticked. Tick
  one and it is searched as if it were missing; only if a candidate passes are the old tracks of
  that language swapped for it, in the same remux. If nothing passes, the file is left exactly as it
  was. Forced and image subtitles are never touched, and the automatic search never replaces.
- 🎧 **See what a file actually carries.** A film's page shows its audio and subtitle languages
  under the poster, and a season's episode table has a column with the same for each episode. They
  are read from the library file itself whenever it changes, including titles your media server
  already had before Perceptor saw them.
- 🔄 **Refresh a title from its detail page.** It re-reads the catalog from TMDB — for a series,
  every season and episode, adding what's new without deleting anything — and re-checks the media
  server, marking as complete what it holds and as missing what it no longer does. What changed is
  shown inline.
- 📅 **A release calendar** at `/calendar`: a month grid of films, shorts and episodes, grouped per
  series and season with a `completed/total` count and coloured by status. A film appears on each
  of its known release days, labelled cinema, digital or physical; its detail page shows the same
  three dates under the year.
- 📥 **A global downloads queue** at `/downloads`: every source of every title, filterable, grouped
  by title and paginated, with a sidebar badge counting what is actively in flight. Titles you don't
  hold are visible read-only.
- 🧹 **Removing a title** from its detail page drops it from your library. If someone else still
  holds it, it stays for them; if you were the last owner, everything in flight is unwound first.
  The file already in your library is never deleted.
- 📊 **One status vocabulary.** Queued, downloading, encoding, done — the same words everywhere, so
  two screens never disagree about the same title. Status is recomputed from the title's sources,
  jobs and media server every time one of them changes, so a title no longer gets stuck reading
  "downloading" after its encode finished. A series is complete once every aired episode is —
  specials don't count, and a newly aired episode with nothing acquired takes it off complete. A
  title being replaced shows the replacement's progress rather than "done", and a torrent waiting in
  qBittorrent's queue reads as queued, not downloading. The downloads panel shows live progress and
  speed for every torrent, plus how fast FFmpeg is encoding, filterable by completed, working or
  error.
- ⏰ **Scheduled tasks** an admin can enable and pace from Settings, for the work that has to happen
  after registration rather than during it.
- ⚙️ **Settings in the UI**, split into tabs: paths, TMDB key, indexers, media server,
  compression (resolution ceiling, subtitle formats, grain and the two trims), scheduling, and which media types are enabled. A read-only **Environment** tab
  shows how the installation is reachable and flags an upload URL that doesn't match your domain.
  **Disabling films or series actually
  disables them** — sidebar, billboard, search and routes all follow, while anything already in the
  pipeline is allowed to finish.
- 🙋 **Per-user preferences** at `/preferences`: interface language, date order (`DD/MM/YYYY` or
  `MM/DD/YYYY`, falling back to the installation's choice and then the interface language), audio
  and subtitle languages, and the torrent groups you care about.
- 👥 **User management**: create, edit and disable users (disabling revokes live sessions
  immediately, not just the next login), with `bin/reset-password` (or, from an install directory,
  `docker compose exec api node dist/scripts/reset-password.js [user]`) as the recovery path when
  nobody can sign in; with no user named it lists them and asks. For an administrator it also resets
  the qBittorrent and Prowlarr logins.

## Install

You need Docker with the Compose plugin, **running** — on macOS and Windows that means Docker
Desktop open and reporting `Engine running`, on Linux `systemctl start docker`. Nothing else — no
Node, no git checkout, no clone. The published images are built for **`linux/amd64` and
`linux/arm64`** natively — this covers Apple Silicon Macs, Windows on ARM, Raspberry Pi 5 and
ARM VPS instances alike, with no emulation. The installer checks the Docker engine's own
architecture before asking anything and stops with a clear message on anything else.

Make an empty directory and run:

```bash
curl -fsSL https://raw.githubusercontent.com/dientuki/perceptor/master/install.sh | bash
```

It downloads `docker-compose.yaml` and `.env`, asks five questions — download folder, library
folder, admin user, admin password, Traefik yes/no (plus the domain and whether to serve HTTPS if
yes) — and derives everything else itself: `PUID`/`PGID`, the group that owns your library, your
timezone, free host ports, and the secrets (`JWT_SECRET`, `SERVICE_TOKEN`, `INDEXER_API_KEY`,
`TORRENT_API_KEY`, the
database password). Then it pulls the published images from GHCR and starts the stack.

When it finishes, the directory holds `docker-compose.yaml`, `.env` and — once the stack has run
once — `./backups`. No source, no `bin/`, no `services/`. Sign in with the admin credentials you
chose; the home page shows how to get a TMDB key — paste it in **Settings** before searching.
Every third-party key lives in Settings, never in `.env`.

Two things it does for you on every start, not just the first:

- **`api` applies its own pending migrations and production seed before it starts listening.** `web`
  and `worker` wait on its health check, so neither ever observes a half-migrated database. Set
  `PERCEPTOR_AUTO_MIGRATE=false` in `.env` to opt out and run them yourself.
- **The database is dumped first.** A one-shot `backup` service writes to `./backups` and keeps the
  five most recent; `api` will not start if the dump fails.

### Subtitle providers (optional)

Subtitle search needs at least one provider, added by an administrator in **Settings →
Subtítulos**. Neither is required for anything else.

- **OpenSubtitles.** Create an account at [opensubtitles.com](https://www.opensubtitles.com/) — an
  opensubtitles.org account does not work — and enter its username and password, plus an API key
  from your account's API consumers page. A free account allows about 20 downloads a day.
- **Subdivx** (Spanish only), reached through the third-party [SubX API](https://subx-api.duckdns.org/docs/getting-started/authentication/),
  which takes a personal API key:
  1. Sign in (or create an account) at [subdivx.com](https://www.subdivx.com/).
  2. Go to **Profile → API Keys** and press **Create New API Key**.
  3. Give it a name (for example `Perceptor`), leave the expiration empty unless you want it to
     lapse, and press **Generate Key**.
  4. Copy the key right away — SubX shows it only once — and paste it into the Subdivx provider in
     Settings → Subtítulos. If you lose it, generate a new one and revoke the old one.

With both configured, pick a default and assign a language to the other one — `es-419` to Subdivx,
say — so that language is searched there first and falls back to the default.

### Music (optional)

Turn music on in **Settings → Música**. It needs no key to work: Apple Music, MusicBrainz and the
Cover Art Archive are free, and TheAudioDB comes seeded with its public test key. Each catalog has
its own switch; Discogs also needs a personal access token from your Discogs account. For better artist logos and
photos, paste a personal [fanart.tv](https://fanart.tv/get-an-api-key/) key there, and replace
TheAudioDB's with your own if you have one. Filling **Settings → General → MusicBrainz contact** with
an email or URL is good manners towards MusicBrainz.

For phone sync, turn it on in Settings, then install Syncthing-Fork on the phone and follow
**Mis dispositivos**. It listens on port `22000` (TCP and UDP; `SYNCTHING_PORT` in `.env` changes
it, for a host that already runs Syncthing). No router port is needed on your own network.

### HTTPS

With Traefik and a domain, the installer can also serve HTTPS from a **local certificate
authority**. A one-shot `certs` service creates the CA in `./certs` once — it is never regenerated —
and issues the certificate Traefik serves; plain HTTP keeps working alongside, with no redirect.
Trust `certs/ca.crt` on every device that opens Perceptor over HTTPS; it is also served without
login at `/ca.crt` and linked from **Settings → Environment**, so a phone can fetch it over plain
HTTP. The CA is pinned to your domain: changing `DOMAIN` means deleting `./certs` and trusting the
new `ca.crt`.

Re-running the installer over a live installation repairs rather than replaces: it fills in what's
missing and leaves every title, setting, user and password alone.

### Updating

Versions are pinned in `.env` as `PERCEPTOR_TAG`, which applies to all six images at once — there
is no per-service tag, and a mixed set fails at runtime. Name the version you want, then:

```bash
docker compose pull && docker compose up -d
```

Migrations and the backup run on the way up, as above. Rolling back is naming the previous tag and
repeating the same two commands.

**Upgrading to the version that ships `104-torrent-api-key-auth`:** re-run `install.sh` in your
install directory first. It refreshes `docker-compose.yaml` and generates `TORRENT_API_KEY` in
`.env`; pulling the images alone leaves `torrent` restarting, because it now refuses to start
without that key (its log says so). Your torrents and the WebUI login are kept.

**Upgrading to the version that ships `133-installation-provided-keys`:** `TMDB_API_KEY` and
`OPENSUBTITLES_API_KEY` in `.env` are ignored from now on. A TMDB key already saved in Settings keeps
working; an OpenSubtitles provider needs its API key entered in **Settings → Subtítulos** before it
searches again.

**Upgrading to the version that ships `156-music-phone-sync`:** re-run `install.sh` in your install
directory. It refreshes `docker-compose.yaml`, which adds the `syncthing` container, and generates
`SYNCTHING_API_KEY` in `.env`; pulling the images alone leaves phone sync unavailable.

## Working method

Perceptor follows **spec-driven development**. `docs/spec/features/` holds one directory per
feature, each with a `spec.md`: requirements, the GraphQL contract delta and acceptance criteria.
Most also have a cross-service `plan.md`, one plan per service and a `tasks.md`. A spec is required
whenever a change touches more than one service, the Prisma schema, the GraphQL contract or a
pipeline stage. Several specs open with the real incident that motivated them.

- **The GraphQL contract is frozen before implementation.** There is no codegen between `api` and
  its consumers: `web`, `worker` and `music` retype the schema by hand, so an unannounced change fails at
  runtime, not at compile time. Each spec's contract delta is approved first and stays read-only
  while services implement it ([`docs/spec/graphql-contract.md`](docs/spec/graphql-contract.md)).
  On the `api` side, the schema is generated code-first from decorators and never edited by hand.
- **A versioned constitution.** [`docs/constitution.md`](docs/constitution.md) holds thirteen articles
  that outrank every other document, such as "GraphQL is the only contract", "no spec, no code" and
  "the library is never deleted" and "no credential in an image". Each article ends with a **Check** line saying how to verify it.
  The document is versioned with semver and keeps a changelog.
- **Development with Claude Code, scoped per service.** The root [`CLAUDE.md`](CLAUDE.md) and one
  `CLAUDE.md` per service (`api`, `web`, `worker`, `music`) document the codebase. [`.claude/commands/`](.claude/commands/)
  implements the `/specify` → `/plan-feature` → `/tasks` → `/implement` flow, and
  [`.claude/agents/`](.claude/agents/) defines one implementer per service that writes only inside
  its own service. `/implement` dispatches the tasks and verifies the diff after each batch.
- **What isn't verified is written down.** [`docs/spec/pending-acs.md`](docs/spec/pending-acs.md)
  lists every acceptance criterion still unticked, per spec, with the blocker named; `bin/audit` and
  `bin/comments` gate dependencies and comments the same mechanical way.
- **Docker-first.** Nothing runs on the host — no host Node, no local MariaDB or Redis. Every
  command goes through a wrapper in `bin/`, and source is bind-mounted so every service hot-reloads.

## Design decisions

```
                       :80 / :443
                           |
                       traefik (opt-in per service via labels)
                  /        |         \                    \
    Host(${DOMAIN})  Host(api.${DOMAIN})  Host(torrent.${DOMAIN})  Host(indexer.${DOMAIN})
        |                  |                     |                      |
   web  :3000  --GraphQL-->  api  :${API_PORT}   torrent (qBittorrent)  indexer (Prowlarr)
                              |        \                 ^                |
                        db (MariaDB) redis (queue)       | AutoRun hook   | proxy for Cloudflare-
                                       |                    on completion | fronted trackers
                       worker (no ingress, Redis queue                   v
                        only, calls back into api over    flaresolverr (no ingress, perceptor-net only)
                        GraphQL)
                       music (no ingress, `music` queue only, GraphQL back into api; the only
                        container that talks to YouTube)
                       syncthing (no ingress; sync port only, library mounted read-only)
```

A one-shot `backup` service dumps the database before `api` starts, and, with HTTPS on, a one-shot
`certs` service issues Traefik's certificate before it starts.

- **`api` is the only source of truth.** `web`, `worker` and `music` never touch the database — everything
  goes through `api`'s GraphQL endpoint, so Prisma, business rules and authorization live in one
  place. The one deliberate exception is the resumable [tus](https://tus.io) upload endpoint,
  because a 40 GB file doesn't fit in a GraphQL mutation.
- **The worker has no ingress.** It publishes no ports and consumes two BullMQ queues, `process`
  (scan) and `encode`, each with its own `Worker`, so an encode that runs for hours never holds up a
  scan. Results go back to `api` as GraphQL mutations; cancellation arrives on a Redis pub/sub
  channel. A third queue, `music-convert`, converts and files music tracks without ever waiting
  behind an encode.
- **Music downloads in a container of its own.** `music` consumes the `music` queue one track at a
  time, five seconds apart, and holds a Redis lease so only one instance runs. It is the only
  container that talks to YouTube, and yt-dlp writes the audio stream exactly as served; converting
  and tagging are the worker's job.
- **JWT auth with a machine credential.** The worker, `music` and qBittorrent's completion hook
  authenticate with a non-expiring service token minted from `JWT_SECRET`; `api` refuses to boot
  without one. Callbacks meant for the service refuse a user's session.
- **Download completion is an event, not polling.** qBittorrent's AutoRun hook runs
  `services/torrent/commands/on-torrent-completed.sh`, which calls the `torrentCompleted`
  mutation. `api` believes it only after asking qBittorrent whether that torrent really finished.
  Apollo answers an auth failure with HTTP 200 and an `errors` array, so the script checks
  both the status code and the body.
- **Reports survive an `api` restart.** The worker retries an outcome report with backoff (5 s, up to
  60 s) only while `api` is unreachable; a rejection `api` actually answered is final. Both outcome
  mutations are safe to receive twice.
- **Media servers are a registry, not a conditional.** Adding one is a module exporting a factory
  plus one line in `services/api/src/clients/media-server/registry.ts`. The Settings options,
  server-side validation and UI selector all derive from that map.
- **Reproducible images.** Each Node service has a multi-stage Dockerfile (`base` / `dev` /
  `builder` / `prod`) and a deny-list `.dockerignore` that keeps `.env*` and host build artifacts out
  of the build context, so images build from a clean checkout with no secrets inside — and no
  third-party key is ever written into one (constitution Article XIII).
- **Compose overlays separate runtime from development.** `docker-compose.yaml` is the runtime and
  only pulls published images. `docker-compose.build.yaml` adds build contexts and stage-qualified
  local tags, and `docker-compose.dev.yaml` adds the source bind mounts.
- **No `NEXT_PUBLIC_*` in the browser bundle.** The upload endpoint is read by a Server Action at
  request time instead of being inlined at build time, so the same `web` image works in any
  deployment.

## Pipeline

1. **Search.** `web` asks `api`, which searches TMDB for films and series in a single list.
2. **Decision: choose the title.** A user registers it. `api` fetches a series' seasons and
   episodes, classifies the title (short, live action / anime / CGI) and checks the media server,
   so anything already there comes in as complete.
3. **Release search.** `api` queries Prowlarr (through FlareSolverr for Cloudflare-fronted
   trackers), groups rows by info hash and caches repeat queries in Redis for ten minutes.
4. **Decision: choose the release.** The user picks a result — or pastes a magnet, or uploads a file.
5. **Download.** `api` adds the torrent to qBittorrent with a per-title save path. A title can race
   several sources; the first to finish wins.
6. **Completion.** The AutoRun hook calls `torrentCompleted`; `api` settles the race and enqueues a
   `process` job.
7. **Scan.** The worker enumerates the files, keeps only what was actually downloaded, matches
   episodes by `SxxEyy` — or, for a Blu-ray disc folder, picks the main playlist — and reports back;
   `api` enqueues one `encode` job per file.
8. **Transcode.** Driven by `ffprobe`, not the filename: every recognized codec to AV1, downscaled
   to the configured resolution ceiling with HDR preserved, tuned for live action, anime or CGI,
   audio to Opus, tracks selected by language preference, optionally trimmed at a dubbing-credit
   tail or a mismatched track end. A disc playlist is assembled into an MKV first. With compression
   off, the file is only renamed and moved.
9. **File and notify.** The output lands in the library, the worker reports `encodeCompleted`, and
   `api` notifies your media server with the host-side path.
10. **Fill subtitle gaps (optional).** With subtitle search set up, `api` works out which wanted
    subtitle languages the file lacks, fetches candidates from the configured providers, the worker checks
    each one's timing (and, for Spanish, its variant), and the first that passes is embedded into
    the library file — replacing that language's existing tracks only when you asked for it.

Music takes a shorter path: the album or track is matched on YouTube Music (or picked from a
torrent), downloaded by `music`, then converted, tagged and filed by the worker's `music-convert`
queue — no transcode, no scan of video files.

The two decisions stay with a person on purpose:

- **The title**, because libraries are per user and nothing downstream runs — indexer queries, disk,
  hours of encoding — until someone decides the title belongs in theirs.
- **The release**, because automatic selection is the goal but not yet trusted to act unattended, apart from the opt-in daily sweeps.
  "Best candidates" shows the set the picker would choose from, so its behaviour can be checked
  against real result lists first. Since the output is re-encoded anyway, the question is which
  release is the best input to the transcoder, not the best file to watch.

## Running from source

For working on Perceptor rather than using it. This path builds every image locally and bind-mounts
your working copy, so edits hot-reload.

1. **Clone**
   ```bash
   git clone https://github.com/dientuki/perceptor.git
   cd perceptor
   ```

2. **Generate `.env`**
   ```bash
   bin/install
   ```
   Creates `.env` from `.env.example`, asks whether to route through Traefik, generates the secrets
   that matter (`JWT_SECRET`, `SERVICE_TOKEN`, `INDEXER_API_KEY`, `TORRENT_API_KEY`) and grants Prisma the privileges
   its shadow database needs. Say no to Traefik unless you want domain-based routing — it needs a
   resolvable hostname for `web`/`api`/`torrent`/`indexer`. Then fill in the rest: ports, DB
   credentials, admin user, download and library paths.

3. **Build the dev images**
   ```bash
   bin/build dev
   ```

4. **Bring the stack up**
   ```bash
   bin/dev
   ```
   Reads `USE_TRAEFIK` from `.env` to decide whether to include Traefik. Without
   Traefik, reach each service directly: `http://localhost:${WEB_PORT}`,
   `http://localhost:${API_PORT}/graphql`. First boot installs each service's `node_modules` into
   your working copy — that's intentional, and it's what your editor's TypeScript server reads.

   `bin/dev` starts the images that already exist and does **not** build. Re-run `bin/build dev`
   whenever a `Dockerfile` or a dependency changes; source edits alone don't need it.

5. **Sign in** as `ADMIN_USER` with the password you typed during install (it is never stored in `.env`) and open **Settings** to paste your TMDB API key —
   a fresh checkout ships it empty, and the home page shows a tutorial for getting one until you do.

The schema is applied for you: `api` runs its pending migrations at boot here too. `bin/dbinit` is
the one thing you may still need by hand, on a fresh `db` volume, before `prisma migrate dev` can
create its shadow database.

Local builds are tagged `perceptor-<svc>:local-dev` and `perceptor-<svc>:local-prod` — a name that
exists in no registry and records the stage it came from, so a `dev` and a `prod` build of the same
service can never shadow each other. `torrent` and `indexer` are single-stage and keep a plain
`perceptor-<svc>:local`.

> **Upgrading an existing checkout?** Run `bin/install` again and answer *no* to regenerating `.env`.
> It fills in any missing secrets without touching what you already configured. `api` will not boot
> with `JWT_SECRET` unset — that's by design.

## Day-to-day commands

These are for a source checkout — an installation made with `install.sh` has no `bin/` and uses
`docker compose` directly. Nothing runs on the host, so always go through the wrappers — each one
checks for a reachable Docker engine first (`bin/_docker.sh`), so a stopped daemon says so instead
of failing halfway through:

| Command | What it does |
| :-- | :-- |
| `bin/install` | Generate `.env`, configure Traefik/domain, mint secrets, grant Prisma its privileges |
| `bin/build <dev\|prod> [service]` | Build images without starting anything; no service builds all six |
| `bin/dev [args…]` | Bring the stack up in dev mode from the existing `local-dev` images; extra arguments go to `docker compose up` (pass `-d` yourself to detach) |
| `bin/prod` | Bring the stack up in prod mode (`prod` stage, rebuilds first) |
| `bin/stop [-y]` | Stop this directory's stack, then offer to stop any Perceptor container still running outside it (another checkout, an end-user install directory). Stop only — nothing is removed, no volume touched |
| `bin/cli <service> <cmd…>` | Run any command inside a running container |
| `bin/npm [service] <args…>` | npm inside a service (defaults to `web`) |
| `bin/bash <service>` | Interactive shell in a container |
| `bin/mysql [args…]` | MariaDB client against `db` |
| `bin/dbinit` | Grant Prisma its privileges (once, per fresh `db` volume) |
| `bin/dbreset` | Reset the schema, reseed, and flush Redis — dev state only |
| `bin/reset-password [user]` | Reset a user's password — the recovery path when no admin can log in; with no argument it lists the users and asks; for an administrator it also resets qBittorrent and Prowlarr |
| `bin/audit [service]` | Production npm advisory gate: fails on any `high`/`critical` finding not in `tools/audit/allowlist.json` with a reachability argument |
| `bin/comments [service]` | Comment convention gate: fails on a Spanish comment or test description, or a malformed/dangling `// Spec NNN, <ref>` locator |
| `bin/pending-acs [--check]` | Regenerate `docs/spec/pending-acs.md`, the list of acceptance criteria not yet verified; `--check` only reports staleness |
| `bin/site [--serve]` | Rebuild the public landing page in English and Spanish; `--serve` previews it on `http://localhost:8089/` |

Common Prisma tasks:

```bash
bin/cli api npx prisma migrate status
```

```bash
bin/cli api npx prisma migrate dev --name your_migration_name
```

```bash
bin/cli api npx prisma studio
```

## Troubleshooting

### `Cannot connect to the Docker daemon` — Docker is installed but not running

The installer stops before asking anything:

```
Docker is installed but its engine is not running.
```

Having the `docker` command is not the same as having the engine behind it: both the CLI and the
Compose plugin answer perfectly well with the daemon stopped, which is why the installer checks for
the engine itself rather than trusting `docker compose version`. Start it and run the installer
again:

- **Docker Desktop (macOS, Windows):** open the app and wait until the status reads
  `Engine running`. Installing Docker Desktop does not start it, and it does not start at login
  unless you turn that on in **Settings → General**.
- **Linux:** `sudo systemctl start docker`, plus `sudo systemctl enable docker` so it comes back
  after a reboot.

`docker run hello-world` is the one-line confirmation that the engine is reachable before you try
again. An older installer (before this check existed) would ask all five questions first and only
then fail on `Cannot connect to the Docker daemon at unix:///var/run/docker.sock` — the cause is the
same, and re-running the installer after starting Docker picks up where it left off without losing
the answers already written to `.env`.

### `no matching manifest for linux/arm64/v8 in the manifest list entries` — unsupported engine architecture

This came from a pre-`083` installer pulling images that only existed for `linux/amd64`. The
current installer checks the Docker engine's own reported architecture (not the host CPU, since
the engine may be remote) before asking anything, and stops with:

```
Docker's engine reports an architecture Perceptor does not publish images for: <detected>.
Supported architectures: x86_64, aarch64.
```

The published images cover `linux/amd64` and `linux/arm64`, which is every Mac, Windows machine
and ARM host in ordinary use — Windows on x86 runs containers through WSL2 (`linux/amd64`, already
published) and does not need the arm64 image at all. If you still see the raw `no matching
manifest` error on a current installer, re-run `curl -fsSL
https://raw.githubusercontent.com/dientuki/perceptor/master/install.sh | bash` in the same
directory — it is reentrant and will not overwrite anything already written to `.env`.

### `EACCES: permission denied, mkdir '/media/library/...'` — the library is a separate disk

An encode finishes and then fails at the very last step, when it creates the destination folder:

```
[worker] encode falló job-300: Error: EACCES: permission denied, mkdir '/media/library/Movies'
```

This is a risk on any host where `HOST_DESTINATIONS_DIR` is not on the same filesystem as the rest
of the installation — a second internal disk, an external or USB drive, an NFS/SMB share. An
external drive is the likeliest case of all: it mounts later than an internal one, and it may not
be plugged in when the machine boots at all. Check what the container actually sees:

```bash
docker compose exec worker ls -lan /media/library
```

An empty, `root:root` directory means the containers are not looking at that disk at all. Docker
bind-mounts a path, not a filesystem: if the stack starts before the disk is mounted, it binds the
empty mountpoint stub underneath, and the container stays pinned to it for its whole life — the
disk mounted a minute later is invisible inside it. On a reboot this is a race between
`docker.service` and the mount unit, and an `fstab` entry marked `nofail` is not ordered before
Docker, so it can lose. `journalctl -b` shows it:

```
01:26:34  dockerd  starting container   <- binds /mnt/perceptor
01:27:43  systemd  Mounted /mnt/perceptor.
```

Restarting the containers with the disk already mounted fixes it — the mounts are rebuilt on every
start, not only when the container is created:

```bash
docker compose restart
```

To stop it happening on the next boot, order Docker after the mount (`sudo systemctl edit
docker.service`, substituting your own path):

```ini
[Unit]
RequiresMountsFor=/mnt/perceptor
```

The `api` mounts the same path read-only, so while this is broken it also reports an empty library
when reconciling against the media server.

## Known limitations

Rough edges, stated plainly:

- **Automatic acquisition is opt-in and basic.** The daily sweeps take the top-ranked release
  ("best candidate") for newly aired episodes and for films inside a window you marked; there is
  no manual review step and no upgrade later. Everything else is still picked by a human.
- **AV1 encoding is CPU-bound by design** — no current consumer GPU encodes AV1 in hardware, and
  the pipeline has no GPU-accelerated stage of any kind.
- **Cloudflare detection is Prowlarr's call.** An indexer added from Perceptor gets the FlareSolverr
  tag when Prowlarr's definition marks it as Cloudflare-fronted; one added directly in Prowlarr's
  UI, or one Prowlarr doesn't mark, still needs the tag by hand.
- **Jellyfin and Plex are the only media server clients**, and both are expected to run outside
  this stack. Plex is index-backed and falls back to a full refresh when a path-scoped scan can't
  be done. Embedding the `.srt` files a media server saved next to a film works only with Jellyfin;
  subtitle search works with any of them.
- **Subtitle search runs on a small quota.** A free OpenSubtitles account allows about 20 downloads
  a day, and a search can spend up to three per missing language. That is why there is no
  scheduled sweep and no button for a whole season or series. Subdivx only has Spanish subtitles
  and goes through a third-party gateway, the SubX API, which needs its own key. OpenSubtitles needs
  an API key of your own too, entered in Settings; without it that provider is simply off.
- **Libraries don't overlap.** Each user sees only their own titles; a title someone else registered
  answers "not available for this user" rather than rendering. There is no shared or household
  library. The one exception is the `/downloads` queue, which shows every title's sources to any
  signed-in user, read-only for the ones they don't hold.
- **Automatic film grain is still being tuned.** The detector's probe threshold is provisional, and
  a short never gets the probe at all.
- **A paused encode restarts from zero.** Play after Stop runs the whole encode again; there is no
  resuming from the middle.
- **The trims only look at the last five minutes.** A dubbing-credit tail or a track mismatch that
  starts earlier than that is not detected.
- **Music depends on services that rate-limit.** MusicBrainz is asked at most once every 1.1
  seconds, so registering a large discography takes a while; YouTube may answer with a bot check,
  which holds the music queue and, if it persists, pauses it until you resume. Phone sync is
  Android only. Only FLAC disc images
  are split by their `.cue`; other formats are refused. Albums registered before Apple Music became
  the primary catalog are not re-identified.
- **No quality profiles, no upgrade loop.** Perceptor normalizes what it gets rather than chasing a
  better release later — a deliberate omission, not a backlog item.
- **The installer only knows how to repair a *finished* installation.** Re-running `install.sh`
  treats "there is a `.env`" as "the previous run completed", so an install interrupted partway
  leaves a `.env` it will skip rather than finish. Delete the directory and start over.

## License

Perceptor is free software, licensed under the [GNU Affero General Public License v3.0](LICENSE)
(`AGPL-3.0-only`). You can use, study, modify and share it; if you distribute a modified version, or
run one as a service other people use over a network, you must offer them its source under the same
license.

## Responsible use

Perceptor is intended for managing media you have the rights to download, store and transcode.
