---
title: Perceptor Constitution
version: 1.27.0
ratified_at: 2026-08-09
last_amended: 2026-12-31
---

# Perceptor Constitution

The non-negotiable rules of this codebase. Everything here is already true of the repository —
this document writes it down so that a spec, a reviewer, or an agent can be held to it.

Every article carries a **Check** line. A principle nobody can verify is decoration, not a rule.
When an article and a `CLAUDE.md` disagree, the article wins and the `CLAUDE.md` is the bug.

Amend through `/constitution`. Bump `version` (semver: MAJOR for removing or reversing an
article, MINOR for adding one, PATCH for wording) and append to the Changelog.

---

## Article I — Docker-first

Nothing runs on the host. There is no host toolchain, no host MariaDB, no host Redis. Every
command goes through a wrapper in `bin/`, which shells into the running container.

`npm`, `npx`, `nest`, `prisma`, `next`, `tsc`, `vitest` and `jest` are **never** invoked directly.

**Check** — a command in a spec, plan, task or agent report that does not start with `bin/` and
is not a plain `git`/`docker compose` invocation violates this article.

## Article II — GraphQL is the only contract

`web`, `worker` and `music` reach `api` exclusively through GraphQL:

- `web` uses `fetchGraphQL` (`services/web/src/lib/graphql-client.ts`);
- `worker` uses its own client (`services/worker/src/api/graphql-client.ts`);
- `music` uses its own client (`services/music/src/api/graphql-client.ts`), a deliberate copy of
  `worker`'s (`126-youtube-music-acquisition`).

None of the three ever touches the database. `api` reaches `worker` and `music` only through the
Redis queues it produces. Neither of them exposes an HTTP endpoint for `api` to call.

**One exception, and it is closed**: `POST/PATCH/HEAD /uploads` on `api`
(`services/api/src/uploads/`) is REST because a resumable multi-gigabyte tus upload fits neither a
GraphQL mutation nor a Next Server Action. It closes its own loop inside the request that receives
the last chunk. No second REST route may be added without amending this article.

**Check** — two checks:

- `grep -rn "@prisma/client" services/web/src services/worker/src services/music/src` returns
  nothing. Any hit is either a pre-GraphQL leftover to delete or a violation to reject.
- In `docker-compose.yaml`, neither `worker` nor `music` declares `ports:` or a `traefik.enable`
  label.

## Article III — The database belongs to `api`

Prisma lives in `services/api/prisma/` and only `api` holds a client. There is no `db` service to
assign work to, and no agent owns the database independently of `api`.

Every schema change is a migration in `services/api/prisma/migrations/`, generated through
`bin/npm api run prisma:migrate`. Hand-written SQL against a running database is for **inspection
only** (`bin/mysql -e 'select …'`); it never changes schema or seeded state.

**Check** — `git status services/api/prisma/` after a schema change shows both a modified
`schema.prisma` and a new migration directory. One without the other is a violation.

## Article IV — The GraphQL schema is generated, never written

`api` is code-first: `autoSchemaFile` in `app.module.ts` regenerates
`services/api/src/schema.gql` on every boot from the decorators in each module's `entities/` and
`dto/`. The file carries a generated-file banner.

To change the schema you change a decorator. Editing `schema.gql` is always wrong — the next boot
silently reverts it.

**Check** — `schema.gql` never appears in a diff *alongside* no decorator change. It may appear
alone as a regeneration artifact; it may not appear as an authored edit.

## Article V — Paths are relative to a media root

`api` declares exactly two roots (`HOST_DOWNLOADS_DIR`, `HOST_DESTINATIONS_DIR` and their
`CONTAINER_*` twins). The `path_downloads` / `path_movies` / `path_shows` settings are **segments
relative to those roots**, never absolute container paths.

An absolute container path never crosses the GraphQL boundary in either direction. `web` shows and
edits the host-side path; `worker` receives a resolved `outputRoot` in its job payload;
`MediaRootsService` (`services/api/src/media-roots/`) owns every translation, including
`containerToHostPath()` for the media-server notification.

**Check** — no string starting with `/media/`, `/downloads/` or any `CONTAINER_*` value appears in
a GraphQL response or in `services/web/src`. `media-roots.service.spec.ts` covers the escape cases.

## Article VI — Language

Code comments are **English**. Identifiers, type names, documentation, spec files and commit
messages are **English**. Test descriptions follow the code: English `it(...)` strings. A comment
found in Spanish is not grandfathered — it is either translated or, more often, replaced by
Article XI's fourth exception, the spec locator.

Commits are `[scope] lowercase message`, scope being the service (`[api]`, `[web]`, `[worker]`,
`[docs]`).

**Check** — reading any new file, the comments are English and the identifiers are English.

## Article VII — No spec, no code

A change starts as a feature spec (`docs/spec/features/NNN-slug/spec.md`, via `/specify`) when it
does **any** of:

- touches more than one service,
- changes the Prisma schema,
- changes the GraphQL contract,
- adds or removes a pipeline stage.

Everything else — a bug fix, a rename, a doc correction, a change confined to one file — does not
need one. This article exists to prevent cross-service improvisation, not to add ceremony to small
work.

**Check** — a diff touching two or more `services/*` directories has a corresponding
`docs/spec/features/NNN-*/` directory.

## Article VIII — The contract is frozen before implementation starts

The GraphQL delta of a feature — every new type, field, mutation, argument and error condition —
is written into `spec.md` under `## GraphQL Contract Delta` and approved **before** any service
begins work.

While a feature is being implemented that delta is **read-only** to implementers. A service that
finds the contract wrong stops and reports; it does not adjust the contract to fit its own slice.
Changing it means going back to `spec.md`, re-approving, and telling the other services.

This is the article that makes parallel per-service work safe. There is no codegen between `api`
and its three consumers. `web`, `worker` and `music` each retype the slice of the schema they use
by hand, so an unannounced contract change fails silently at runtime, not at compile time. See
`docs/spec/graphql-contract.md`.

The same freeze covers the queue payload. `services/worker/src/queue/types.ts` and
`services/music/src/queue/types.ts` are hand copies of the matching part of
`services/api/src/queue/types.ts`, with no compiler across them either.

**Check** — the final `schema.gql` diff matches the `## GraphQL Contract Delta` in `spec.md`. Any
difference is either an unreported contract change or a stale spec; both must be resolved before
the feature closes.

## Article IX — Test where failure is silent

Coverage is not a goal. Tests are owed to code where a bug produces **no error anywhere** — wrong
results, stuck state, or a security hole that looks like success.

The two mature suites in this repository are the standard:

- `services/api/src/media-roots/media-roots.service.spec.ts` — a bug here is a real path
  traversal, so it runs against a real `mkdtemp` with real symlinks rather than mocks.
- `services/api/src/clients/torrent/magnet.spec.ts` — an infoHash that does not match what
  qBittorrent reports leaves a movie in `DOWNLOADING` forever with no error in any log.

Both open with a paragraph stating what class of bug they defend against. New specs do the same.

Conversely, the 18-line `expect(service).toBeDefined()` files under `services/api/src/users/` are
`nest g` scaffolding. Do not extend them and do not imitate them.

**Check** — every new test file opens with a comment naming the failure it prevents. If that
sentence cannot be written, the test is probably not owed.

## Article X — Prefer simplification

A fix reduces or consolidates code. Removing a branch, collapsing two paths that do the same thing,
or deleting something nothing imports are all preferable to adding.

Do not add a layer, a flag, an abstraction or a special case unless the change is impossible without
it. "Might be useful later" is not a reason; the later change can add it, with the use case in hand.

Deliberate duplication can outrank this article, but only by spec-level decision, not by default —
Article X asks for less code, not for fewer files at any cost, and a case kept separate on purpose
stays separate only until a spec says otherwise. `006-media-search` once named `movies`/`shows` and
the three twins of `attachTorrentSource` as such a case; `088-acquisition-path-unification` closed
both — the attach body is now one shared service parameterized per target, and catalog
search/cache/enrich is now one shared service parameterized per type. What `006` still protects is
narrower: `register`/`hydrate`/`refresh` staying two independent services, not a shared base class.

**Check** — the diff removes more than it adds, or the addition names the constraint that made it
unavoidable.

## Article XI — No comments

Code carries no explanatory comments, no docblocks, no TODO/FIXME notes, no suppression directives,
and no commented-out code. Intent is expressed through names, structure and tests; rationale belongs
in the commit message, the PR, or the feature spec.

Four exceptions, and only these:

1. **A link to external documentation.** A URL for a third-party API or format that the code
   implements against — the qBittorrent WebUI endpoint above each method in
   `services/api/src/clients/torrent/client.ts` is the reference. The link is the exception, not the
   prose around it.
2. **The test header required by Article IX** — one paragraph at the top of a spec file naming the
   class of failure it defends against. It is a filter for whether the test is owed, not
   documentation. Inside the file this article applies in full: intent goes in the `describe` and
   `it(...)` strings.
3. **Doc comments on a security guard** — `MediaRootsService.resolveFromRoot()` is the one that
   exists today. The reasoning a traversal guard defends against cannot live in its name.
4. **A locator to the spec that explains the code**, in exactly the form
   `// Spec NNN, <ref>[ <ref>…]` (`<ref>` one of `REQ-n`, `NFR-n`, `AC-n`, `Tnnn`; `;` between
   specs), with no other text on the line. It replaces the design detail rather than carrying it —
   the detail lives in `docs/spec/features/NNN-*/`, which is where a reader goes next. The same
   spelling may also appear inline, alongside prose, inside an exception-2 test header or an
   exception-3 guard doc comment, where the prose is the point and the locator is what makes it
   easy to find again (`086-comment-locator-convention`).

Shebangs are not comments.

**Check** — a new file has no comment that is not a URL, a test header, a guard's doc comment, or a
well-formed spec locator.

## Article XII — The library is never deleted

Perceptor writes to the destinations root and never removes from it. No feature, no cleanup path
and no user action deletes a transcoded file, a title's folder, or anything else under
`HOST_DESTINATIONS_DIR`/`CONTAINER_DESTINATIONS_DIR`. Deleting a download, a source, a job or a
title removes rows, queue entries, torrents and whatever lives under the **downloads** root —
never the finished file it produced. A user who wants a file out of their library removes it
themselves, or through their media server.

One exception, and it is not a library file: a scratch file the worker itself created beside the
destination and still owns. This covers:

- the `<final>.part.<ext>` written during an encode (`services/worker/src/ffmpeg/runner.ts`), a move
  with compression off (`services/worker/src/encode/passthrough.ts`) or a subtitle remux, removed when
  the operation fails, is cancelled or completes;
- the empty `.<name>.perceptor-probe` file the subtitle remux writes to test ownership, removed right
  after;
- the `<final>.part.<ext>` the music filing job writes beside a track's destination
  (`services/worker/src/jobs/music-file.job.ts`, `128-music-library-filing`), removed when the
  filing fails, is cancelled or completes. Its rename never replaces a file already at the
  destination: an existing file is adopted as it is and the `.part` is removed.

A temporary this codebase created and still owns is not the library.

Two more, both narrow and both for one title at a time:

1. **A library `.mkv` may be replaced by its verified remux.** The worker writes the remux, which
   only appends subtitle tracks, to the same `<final>.part.mkv` scratch name. It checks the remux
   against the original, then replaces the original with one atomic `rename`. The scratch file is
   removed on every other outcome. Nothing is ever deleted to make room: the original path exists
   at every instant.
2. **The sidecar subtitles that remux embedded may be deleted, after the rename and never before.**
   Only the exact `.srt` paths the embed request named are deleted. Each must be a regular file in
   the same directory as the replaced `.mkv`. A failed embed deletes nothing.

The first exception applies in four cases:

- at an administrator's explicit request (`101-jellyfin-subtitle-embed`);
- when `103-subtitle-search` embeds the subtitles it fetched and validated, for a title one of its
  owners opted into, or for a title one of its owners asked to search by hand
  (`106-manual-subtitle-search`), whatever that owner's preference. The press is the consent, for
  that one film or episode;
- when one of a title's owners uploads subtitle files for that one film or episode
  (`124-subtitle-upload`). The upload is the consent. Administrator rights are not required;
- when one of a title's owners requests the translation of a subtitle for that one film or episode
  (`105-subtitle-translation`), from its button or together with an upload. The request is the
  consent. Administrator rights are not required. The translation is appended as a new track and
  replaces none.

The second exception applies only to the administrator's request. An embed started by a `103`
search, however it was requested, reads its subtitles from the downloads root, and so do a `124`
upload and a `105` translation, which `api` stages there. None of them has a sidecar to delete, and
none removes anything under the destinations root.

A third, also narrow, and the only write that changes a library file without replacing it:

3. **A library `.mkv` may have its Matroska `Tags` element edited in place**
   (`123-grouped-provenance-tags`), only through the library tag migration an administrator starts
   by hand from Settings → Environment. The edit (`mkvpropedit`) rewrites Perceptor's own tags and
   nothing else. Every stream, every track header and every other element stays as it was. There
   is no copy, no `.part` file and no `rename`, and nothing is deleted.

   This exception accepts a risk the other two do not: the edit is **not atomic**. A crash in the
   middle of the tag write can damage that one file's header, and there is no copy to fall back to.
   The worker narrows the risk. Before writing anything, it checks that the file is readable,
   writable and probeable. After the edit, it probes the file again and compares streams, codecs,
   durations and track languages/titles with the first probe. A file that fails a check before the
   edit is left untouched. A mismatch after the edit is reported and logged with its path for the
   administrator to inspect, and is never "fixed" by a further write.

A fourth, with the same risk as the third and on music files:

4. **A music file Perceptor filed may have its tags and embedded cover rewritten in place**
   (`144-music-album-retag`), in ten cases only:

   - the album retag one of the album's owners asks for, which rewrites its tags and cover;
   - one of the album's owners changing or resetting the album's title (`144` v0.2.0), which runs
     that same album retag once the seventh exception's folder rename has succeeded;
   - one of the album's owners switching whether the album is a compilation
     (`154-music-compilations-album-artist`), which runs that same album retag, once the seventh
     exception's folder move has succeeded when the album has a library folder (`171`);
   - an administrator changing the compilation album artist in Settings → Música (also `154`),
     which runs that same album retag for every compilation, started by `api` when each album has
     no other music work in flight;
   - the library cover rework an administrator starts from Settings → Música
     (`153-music-cover-quality-rework`), which rewrites **only the embedded front cover**. Every
     other tag is kept as it was read;
   - the album retag `api` starts by itself, with no user action, once an album that had a track
     filed without its MusicBrainz identity (`163-music-late-enrichment-retag`) holds a release,
     started when the album has no other music work in flight, in the name of the album's
     earliest owner, and only for an album carrying the stored mark of that filing;
   - the album retag `api` starts by itself, with no user action, for an album that an automatic
     artist merge (`168-music-artist-merge`) moved onto another artist row, so its artist tags read
     the surviving artist. It is started only for an album with at least one track Perceptor filed,
     when the album has no other music work in flight, in the name of the album's earliest owner.
     The merge never renames or moves the album's folder;
   - one of the album's owners uploading or resetting the album's own cover
     (`174-music-album-cover`), which marks the album owed a retag in that owner's name and lets
     the owed-retag sweep rewrite the embedded front cover (and the other tags) once the album has
     no other music work in flight. It marks only an album holding at least one track Perceptor
     filed, never one with only adopted files;
   - the album gain `api` starts by itself, with no user action, once a filing leaves an album with
     every track filed by Perceptor and measured (`178-music-r128-gain`), started when the album
     has no other music work in flight. It writes **only the loudness tags** (`R128_*` for Opus,
     `REPLAYGAIN_*` for the other formats); every other tag and the picture stay as they were read.
     Every file of the album is checked and measured before the first one is written, so a file
     that fails leaves all of them untouched;
   - the album retag `api` starts by itself, with no user action, once a filing left the album's
     filed, non-adopted tracks with different embedded pictures (`182-music-album-one-cover`),
     started when the album has no other music work in flight, in the name of its earliest owner.
     Only a filing marks the album, so a retag that could not write a file never causes another one.

   In every case, the audio is never touched. The retag itself copies, renames and deletes
   nothing; the one rename a title change makes is the seventh exception's, before the retag
   starts. A file Perceptor adopted rather than filed is never touched.

   As in the third exception, the write is **not atomic** and there is no copy to fall back to.
   Before writing, the worker checks that the file is a regular, readable and writable file that
   probes as audio, and reads its audio packets. After writing, it reads them again and compares.
   A file that fails a check before the write is left untouched. A mismatch after the write is
   reported and logged with its path, and is never "fixed" by a further write.

A fifth, the only deletion of a file Perceptor delivered to the library:

5. **A music file Perceptor filed may be deleted** (`146-music-library-clean`), only through the
   clean one of the album's owners asks for, and only at the exact path recorded when Perceptor
   filed it. The worker deletes it after checking that it is a regular file, not a symbolic link,
   inside that album's library folder under the music folder. A file Perceptor adopted rather than
   filed is never deleted by that clean, whoever asks. The one case that may delete an adopted file
   is an owner replacing the album's acquisition (`147-music-album-replace`) by a torrent, a magnet
   or an upload, or switching the album to a different edition (`151-music-edition-switch-replace`),
   after accepting the warning that names how many files will be deleted. Both run the same clean, at
   the exact path recorded when the file was adopted, with the same checks.
   No folder is ever removed, an emptied album folder included, and no cover, sidecar or other file
   in the folder is touched, nor any file no track records.

   The clean is the user's undo of a wrong acquisition, the one case where keeping the file does
   harm: a file left in place is adopted again by the next acquisition of the album, so the bad
   copy can never be replaced. A replace extends that to adopted files because the user is
   replacing the whole album with a release they chose; an adopted file left behind would keep its
   track `COMPLETED` and the new copy of it unused. An edition switch is the same choice: the files
   belong to the edition being left, and a file left behind would be adopted by a track of the new
   one. It applies to music only; a film or episode file is never deleted.

A sixth, which writes no library file at all:

6. **The device folders under `path_devices` are not the library** (`156-music-phone-sync`).
   `path_devices` is a folder of the destinations root, so that a hardlink to a library file can
   live there, and it never overlaps a library folder: it is never equal to, inside or containing
   `path_music`, `path_movies`, `path_shows` or `path_shorts`. Inside one device's folder, the
   worker may create directories, hardlinks to music files in the library and `.m3u8` playlists.
   It may remove those same links and playlists, and the directories it emptied, when the device's
   rules no longer cover them or the device is removed. It never removes anything outside that one
   device's folder, never follows or deletes a symbolic link, and never copies a library file
   there. Removing a hardlink never removes the library file it shares an inode with. A library
   file is never written, renamed or deleted by this exception.

A seventh, the only rename of a library folder:

7. **A music album's library folder may be renamed** (`144-music-album-retag` v0.2.0), in two
   cases only: the title change one of the album's owners asks for, or its reset to the catalog
   title, and the compilation switch one of them asks for (`171-music-compilation-folder-move`).
   It is one `rename` of the directory recorded as the album's library folder. A title change
   renames it to a new name **inside the same parent**. A compilation switch moves it to a
   different parent, only between `music_compilations_folder` and the album artist's folder, both
   direct children of the music folder, keeping the folder's own name; it may create that missing
   parent directory with one `mkdir`, and never removes a parent, even an emptied one. It never replaces an existing path, never crosses filesystems (an `EXDEV` is
   a failure, never a copy), and no file inside is copied, opened, written or deleted: every file
   keeps its bytes and its inode. Everything in the folder goes with it, adopted files included,
   because they change only the name or the parent of the folder that holds them. An album never
   moves to another parent folder except in the compilation switch's case, and a track file's name
   changes only in the one case below.

   **One filed track file may be renamed** (`173-music-track-edit` v0.2.0), only when an owner
   saves or resets that track's title. It is one `rename` of that one file, inside its own folder,
   to the same name with the same number prefix and extension and the cleaned new title. It never
   replaces an existing path, never crosses filesystems (an `EXDEV` keeps the old name), never
   touches an adopted file, and runs only after the file's tags are written and its audio packets
   are verified unchanged. A refused rename keeps the old name and is not an error.

   Unlike the third and fourth exceptions, this write is atomic: the folder exists under exactly
   one of its two names at every instant. Before renaming, the worker checks that the source is a
   directory and not a symbolic link, that source and target resolve inside the music folder under
   the library root with the same parent (for a compilation switch: that each parent resolves to
   a direct child of the music folder and the last segment is unchanged), and that the target does
   not exist. A failed check renames nothing, and a failed rename is reported and never retried with a further write.

Everything else in the library stays write-only: no other file, folder or sidecar is ever removed.

This is why every deletion path resolves its target against a media root before touching disk
(Article V): the guard that keeps a delete inside `downloads` is the same guard that keeps it out
of `destinations`.

**Check** — every filesystem removal in `services/*/src` (`rm`, `rmdir`, `unlink`) falls in one of
these cases:

- it resolves inside the downloads root;
- it is a worker scratch file named above: the `.part.<ext>` cleanup in `runner.ts`,
  `passthrough.ts`, `services/worker/src/jobs/subtitle-embed.job.ts` or
  `services/worker/src/jobs/music-file.job.ts`, or the subtitle job's `.perceptor-probe`;
- it is that job's sidecar `unlink`, gated by `services/worker/src/subtitles/sidecar-guard.ts` and
  reachable only after its `rename`;
- it is the fifth exception's `unlink` in `services/worker/src/jobs/music-clean.job.ts`, reachable
  only after that job's path check;
- it is the sixth exception's removal of a link, playlist or emptied directory by the device
  folder rebuild job (`156-music-phone-sync`), reachable only after that job's check that the path
  resolves inside one device's folder under `path_devices`.

Any other path under the destinations root is a violation, and `services/api/src` contains no
removal under it at all (the destinations root is mounted read-only in `api`).

The cases of the first exception are checked by their callers:

- `embedStaged` (the embed of staged tracks) is called only from `services/api/src/subtitle-search/`,
  from the service behind `124`'s two mutations (`uploadMovieSubtitles`/`uploadEpisodeSubtitles`)
  and from `services/api/src/subtitle-translation/` (`105`);
- a search is created only by `SubtitleSearchRequestService`, whose callers are a delivery
  (`process-jobs/`) and `106`'s two mutations;
- both of `124`'s mutations refuse a caller who does not own the title;
- a translation is created only by `105`'s `requestSubtitleTranslation` and by `124`'s two mutations,
  each of which refuses a caller who does not own the title, and its embed names no language to
  replace.

`grep -rn "embedStaged\|requestFor" services/api/src --include=*.ts` shows no other caller outside
tests.

The third exception has two checks:

- `grep -rn "mkvpropedit" services/*/src --include=*.ts` finds spawns only in the worker's library
  tag migration job, and none outside tests;
- the only `api` operation that creates migration work, `startLibraryTagMigration`, is guarded by
  `AdminGuard`.

The fourth exception has two checks:

- retag items are created only by these `api` paths, and no item is ever created for an adopted
  track:
  - `retagMusicAlbum`, which refuses a caller who does not own the album;
  - `setMusicAlbumCompilation`, which refuses a caller who does not own the album;
  - `startMusicCoverRework`, guarded by `AdminGuard`, whose items are all cover-only;
  - `setMusicReadableNames` (`169`) and `setMusicTrackDetails` (`173`), which refuse a caller who
    does not own the album and mark only an album holding a filed, non-adopted track whose title or
    artists changed;
  - `setMusicAlbumCover` (`174`), which refuses a caller who does not own the album and marks only an
    album holding a filed, non-adopted track;
  - the owed-retag sweep, which acts only on albums marked either by a changed
    `music_compilations_album_artist`, written only through `updateSettings`, guarded by
    `AdminGuard`, or by `MusicAlbum.filedWithoutIdentityAt` (`163`), written only when a track's
    tags are built for an album with no MusicBrainz release and promoted only once the album
    holds one, or by an artist merge (`168`), written only in the merge's own transaction for an
    album it moved that has a track with a recorded `filePath`, never for an album with no owner,
    or by differing embedded covers (`182`), written only in the transaction that records a filing
    (`MusicFilingService.filed`);
- `grep -rn "writeMusicTags" services/worker/src --include=*.ts` finds callers only in
  `music-file.job.ts` (on its own scratch file) and `music-retag.job.ts`, the one in-place writer of
  a library music file's tags and cover, outside tests.

The fourth exception's ninth case has two more checks:

- album gain runs are created only by `MusicAlbumGainService`'s sweep, for an album a filing marked
  (`MusicAlbum.gainOwedAt`), and the run lists only the files of tracks Perceptor filed;
- `grep -rn "writeAlbumGain" services/worker/src --include=*.ts` finds a caller only in
  `music-album-gain.job.ts`, the one other in-place writer of a library music file, outside tests.

The fifth exception has four checks:

- clean items are created only by `cleanMusicAlbum`, by `147`'s replace path behind
  `addTorrentToMusicAlbum`, `addMagnetToMusicAlbum` and `startMusicAlbumUpload`, by an accepted
  `setMusicAlbumEdition` (`151-music-edition-switch-replace`), and by the disc- and track-scoped
  entry points that reach the same replace or clean path: `161`'s `setMusicAlbumDiscYoutubePlaylist`,
  `170`'s `startMusicTrackUpload` and `setMusicTrackYoutube`, and `172`'s `startMusicDiscUpload`
  (closed by `finishMusicAlbumUpload`); each refuses a caller who does not own the album;
- an item for an adopted track (`fileAdopted: true`) is created only by the replace path or by an
  edition switch, only with `force: true`, and is marked `allowAdopted`; `cleanMusicAlbum` never
  creates one;
- `grep -rn "unlink\|rm(\|rmSync\|rmdir" services/worker/src/jobs/music-clean.job.ts` finds one
  `unlink` and no directory removal, and that job is the only worker code that removes a library
  file (the sixth exception's rebuild job removes only inside a device folder);
- the job's tests fail when an adopted track not marked `allowAdopted`, a symbolic link, a path
  outside the album folder (`..`, a sibling album) or a directory is deleted.

The sixth exception has three checks:

- `updateSettings` refuses a `path_devices` that is equal to, inside or containing `path_music`,
  `path_movies`, `path_shows` or `path_shorts`, and refuses a library folder moved over an existing
  `path_devices`;
- the device folder rebuild job creates files under `path_devices` only with `link` (never
  `symlink`, never a copy) and `.m3u8` files through a scratch name renamed in place;
- that job's tests run against a real `mkdtemp` tree with real hardlinks, and fail when it removes
  a path outside the device folder, follows or deletes a symbolic link, or removes the library side
  of a link.

The seventh exception has three checks:

- rename work is created only by `setMusicAlbumTitle` and `setMusicAlbumCompilation`, which refuse
  a caller who does not own the album, and, for a track file, only by `setMusicTrackDetails`, which
  refuses a non-owner and marks only a filed, not adopted, track;
- the worker renames a track file only in `music-retag.job.ts` through `track-rename.ts`, after the
  audio hash check, and its tests run against a real `mkdtemp` tree and fail when it replaces an
  existing target, follows a symbolic link, or leaves the file's folder or extension;
- `grep -rn "rename(" services/worker/src --include=*.ts` finds a rename of a directory under the
  library root only in `music-album-rename.job.ts`; every other `rename` there moves a file, never
  a directory (a delivery into the library, a scratch file renamed into place, or the first
  exception's remux);
- that job's tests run against a real `mkdtemp` tree and fail when it replaces an existing target,
  follows or renames a symbolic link, renames a path outside the music folder, or changes the
  parent folder of a title change, nests a compilation move's parent deeper than one level, or
  changes the moved folder's last segment.

## Article XIII — No credential in an image

No API key, token, password or other credential is written into an image Perceptor builds, local
or published. That rules out a file copied from a BuildKit secret mount, a build-arg, an `ENV` line
in a Dockerfile and a constant in source. The published images on GHCR are public: anyone can pull
one and read every file in it, so a credential inside an image is a published credential. A secret
mount keeps a value out of `docker history`, not out of the filesystem it was copied into.

A third-party credential an installation needs belongs to that installation, never to the project:

- the administrator enters it as a Setting, as with the TMDB key; or
- it reaches the container at runtime from `.env`, through compose.

A feature that needs such a credential works, or degrades visibly, when the administrator has not
entered one. It never assumes a key the image ships with. A provider's policy that asks for "one
key per application" does not outrank this article; the spec that integrates that provider has to
resolve it some other way.

Three things are outside the rule. A credential used only during the build and never written into
the image is allowed, for example `GITHUB_TOKEN` to log in to GHCR. A build-arg that carries no
secret is allowed too, for example `PERCEPTOR_VERSION`. And a key the provider itself publishes for
every client, which identifies no one and grants nothing an anonymous client would not get, may
appear in source as the seeded default of the Setting that holds it, for example TheAudioDB's free
key `123`. It is still a Setting the administrator can replace or empty, never a constant a client
reads directly.

**Check** — all of these hold:

- `grep -rn -- '--mount=type=secret' services/*/Dockerfile` finds nothing;
- `grep -rn '/app/secrets' services/*/Dockerfile services/*/src` finds nothing;
- the build step in `.github/workflows/release.yml` passes no `secrets:` input, and its
  `build-args:` names no credential;
- `docker-compose.build.yaml` declares no top-level `secrets:` and no `secrets:` under a build.


---

## Changelog

| Version | Date | Change |
| :-- | :-- | :-- |
| 1.0.0 | 2026-08-09 | Ratified. Articles I–VI codify rules already in `CLAUDE.md`; VII–IX introduce spec-driven development. |
| 1.1.0 | 2026-08-20 | Articles X (prefer simplification) and XI (no comments) added. XI names the three cases where a comment is still owed; Article VI is unchanged, since it governs the language of a comment, not whether one exists. |
| 1.2.0 | 2026-09-05 | Article XII (the library is never deleted) added, ratified alongside `047-source-deletion`, which needed the boundary written down: a delete unwinds the downloads side of the pipeline and stops there. Frontmatter `version` also corrected — it had stayed at 1.0.0 through the 1.1.0 amendment. |
| 1.3.0 | 2026-10-03 | Article XI gains a fourth exception, the spec locator (`// Spec NNN, <ref>`), ratified alongside `086-comment-locator-convention`. Its "leave them until you are editing that code for another reason" sentence is retired — Spanish comments were the last bloc of legacy drift the exemption covered, and the fourth exception is what they become instead of staying ungoverned. Article VI's matching Spanish-comment carve-out is retired for the same reason. |
| 1.4.0 | 2026-10-06 | Article X's named example is corrected: `006-media-search`'s deliberate duplication of `movies`/`shows`'s catalog search/cache/enrich and the three twins of `attachTorrentSource` no longer exists, closed by `088-acquisition-path-unification`. The article no longer names a specific case as outranking it by default — it states that such a case requires a spec-level decision, and only `006`'s narrower remaining carve-out (`register`/`hydrate`/`refresh` staying two independent services) survives as an example. |
| 1.5.0 | 2026-10-23 | Article XII gains two narrow exceptions, ratified alongside `101-jellyfin-subtitle-embed`, both only at an administrator's explicit request. First, a library `.mkv` may be replaced, by one atomic rename, with its verified remux that appends subtitle tracks. Second, after that rename, the worker deletes exactly the sidecar `.srt` files the remux embedded: guarded paths in the same directory, never on failure. The Check line now names both sites and states that `api` holds no removal under the destinations root. The article's core — no feature, cleanup path or user action deletes a finished file, a title's folder or anything else in the library — is unchanged. |
| 1.6.0 | 2026-10-24 | Article XII's first `101` exception (replacing a library `.mkv` with its verified remux) now also applies when `103-subtitle-search` embeds the subtitles it validated for a title an owner opted into, not only at an administrator's request. The second exception (deleting embedded sidecars) stays administrator-only, since `103` stages its subtitles in the downloads root. The scratch-file exception and the Check line now name every scratch file the worker creates beside a destination: `passthrough.ts`'s `.part.<ext>` and the embed's `.perceptor-probe`, both already in the code and flagged by the audit of that date as uncovered by the Check's wording. |
| 1.7.0 | 2026-10-26 | Article XII's first exception (replacing a library `.mkv` with its verified remux) now also applies when a `103` search that an owner requested by hand through `106-manual-subtitle-search` embeds what it validated, even with that owner's `subtitleSearch` preference off: the press is consent for that one film or episode. The second exception (deleting embedded sidecars) stays administrator-only, since such a search stages in the downloads root like any `103` search. The article gains a Check that the staged-track embed and search creation have no callers beyond a delivery and `106`'s mutations. |
| 1.8.0 | 2026-11-20 | Article XII gains a third exception, ratified alongside `123-grouped-provenance-tags`: an administrator-started library tag migration may edit only the Matroska `Tags` element of a library `.mkv` in place (`mkvpropedit`), with no copy, no `.part`, no `rename` and nothing deleted. Unlike the first exception, this write is not atomic. The article states that risk and what bounds it: the worker checks the file before writing, re-probes it after, and never retries a mismatch with a further write. The Check gains two lines: `mkvpropedit` is spawned only from the migration job, and `startLibraryTagMigration` is admin-guarded. Articles I–XI and the article's core (nothing in the library is ever deleted) are unchanged. |
| 1.9.0 | 2026-11-24 | Article XII's first exception (replacing a library `.mkv` with its verified remux) gains a third case, ratified alongside `124-subtitle-upload`: one of a title's owners uploads subtitle files for that one film or episode. The upload is the consent, and administrator rights are not required. The second exception (deleting embedded sidecars) stays administrator-only, because `api` stages an upload in the downloads root. The caller Check now admits the service behind `124`'s two mutations as a caller of `embedStaged`, and requires both mutations to refuse a non-owner. The third exception and the article's core are unchanged. |
| 1.10.0 | 2026-11-28 | Articles II and VIII name `music` as a third GraphQL consumer, ratified alongside `126-youtube-music-acquisition` (its NFR-8). `music` is a new service, a queue consumer like `worker` that downloads from YouTube Music. It holds the same rules: GraphQL only, never the database, its slice of the schema and of the queue payload retyped by hand. Article II also states that `api` reaches `worker` and `music` only through the queues it produces, never over HTTP. Its Check gains `services/music/src` and a compose check that neither service is exposed. Article VIII states that its freeze also covers the queue payload copies. No other article changes. |
| 1.10.1 | 2026-11-29 | Article XII's scratch-file exception and its Check name one more site, ratified alongside `128-music-library-filing` (NFR-2): the music filing job's `<final>.part.<ext>` beside a track's destination, removed on failure, cancellation or completion. Its rename never replaces an existing library file, which is adopted untouched instead. PATCH: a new site under an existing exception, with no new kind of library write. |
| 1.11.0 | 2026-12-03 | Article XIII (no credential in an image) added. The published GHCR images are public, and the `api` image copied two project keys into `/app/secrets` from BuildKit secret mounts: OpenSubtitles (`107`) and fanart.tv (`130`). Anyone who pulls the image can read them. A third-party credential now belongs to the installation: an administrator Setting, or `.env` at runtime. Unlike earlier amendments, this one does not describe the repository as it is. `107` and `130` violate it when it is ratified, and the change that moves both keys to Settings has to land before the next release. |
| 1.11.1 | 2026-12-03 | Article XIII gains a third case outside the rule, ratified alongside `133-installation-provided-keys` (REQ-9): a key the provider itself publishes for every client, such as TheAudioDB's free key `123`, may appear in source as the seeded default of the Setting that holds it. The client still reads the Setting, never a constant, and the administrator can replace or empty it. PATCH: it narrows how the rule applies to one kind of value and adds no new kind of credential. |
| 1.12.0 | 2026-12-08 | Article XII gains a fourth exception, ratified alongside `144-music-album-retag` (NFR-1): an owner-requested album retag may rewrite the tags and embedded cover of a music file Perceptor filed, in place. It is not atomic, like the third exception, and is bounded the same way: checks before and after, never a second write on a mismatch. Adopted files are never touched. The Check gains two lines for it. The article's core is unchanged. |
| 1.13.0 | 2026-12-08 | Article XII gains a fifth exception, ratified alongside `146-music-library-clean`: an owner-requested album clean may delete a music file Perceptor filed, at its exact recorded path, after the worker checks it is a regular file inside the album's library folder. It is the first exception that deletes a delivered library file, justified by adoption: a wrong file left in place is adopted again by every re-acquisition. Adopted files, folders, covers and sidecars are never deleted, and films and episodes are untouched. The removal Check names the job's `unlink`, and the article gains three checks for it. The article's core is otherwise unchanged. |
| 1.14.0 | 2026-12-09 | Article XII's fifth exception widened, ratified alongside `147-music-album-replace` (REQ-6): an owner who replaces an album's acquisition by torrent, magnet or upload, and accepts the warning naming the files to delete, has the album cleaned with adopted files included, at their exact recorded path and with the same worker checks. `146`'s own clean still never deletes an adopted file, and folders, covers, sidecars and unrecorded files are still never deleted. The Check names the replace path as the only creator of an item for an adopted track. MINOR: a new case of library deletion under an existing exception. |
| 1.15.0 | 2026-12-09 | Article XII's fifth exception widened again, ratified alongside `151-music-edition-switch-replace`: an owner who switches an album to a different edition, and accepts the warning naming the files to delete, has the album cleaned with adopted files included, with the same worker checks as `147`'s replace. The files belong to the edition being left, and a file left behind would be adopted by a track of the new one. The Check names an accepted `setMusicAlbumEdition` as a creator of clean items. `146`'s own clean still never deletes an adopted file. MINOR: a new case of library deletion under an existing exception. |
| 1.16.0 | 2026-12-10 | Article XII's fourth exception widened, ratified alongside `153-music-cover-quality-rework` (NFR-1): besides an owner's album retag, an administrator may start a library cover rework from Settings → Música that rewrites only the embedded front cover of each music file Perceptor filed, in place, at the current cover size and quality. Same risk and same bounds as the retag: not atomic, checks before and after, never a second write on a mismatch, adopted files never touched. The Check names `startMusicCoverRework`, behind `AdminGuard`, as the second creator of retag items; `music-retag.job.ts` stays the one in-place writer. MINOR: a new case of in-place library write under an existing exception. |
| 1.17.0 | 2026-12-10 | Article XII's fourth exception widened, ratified alongside `154-music-compilations-album-artist` (REQ-6, REQ-7): the album retag also runs when an owner switches whether an album is a compilation, and when an administrator changes the compilation album artist, for every compilation, started by `api` once the album is idle. Same bounds as the owner's retag: audio never touched, adopted files never touched, not atomic, checks before and after. The Check names `setMusicAlbumCompilation` and the owed-retag sweep as the two new creators of retag items. MINOR: new cases of in-place library write under an existing exception. |
| 1.18.0 | 2026-12-10 | Article XII gains a sixth exception, ratified alongside `156-music-phone-sync`: the device folders under the new `path_devices` folder of the destinations root are not the library. Inside one device's folder the worker may create directories, hardlinks to library music files and `.m3u8` playlists, and remove those same links, playlists and emptied directories when the device's rules no longer cover them. Nothing is removed outside that folder, a symbolic link is never followed or deleted, and no library file is written, renamed or deleted. `path_devices` may never overlap a library folder, so a media server never indexes the device copies. The removal Check names the rebuild job, the fifth exception's "only worker code that removes a path under the destinations root" becomes "only worker code that removes a library file", and the article gains three checks for the sixth. MINOR: a new exception under an existing article. |
| 1.19.0 | 2026-12-12 | Article XII gains a seventh exception, ratified alongside `144-music-album-retag` v0.2.0 (NFR-7): an owner's change or reset of a music album's title may rename the album's library folder, with one directory `rename` inside the same parent, never replacing an existing path, never across filesystems, with no file inside copied, written or deleted, adopted files moving with their folder untouched. It is atomic, unlike the third and fourth. The fourth exception gains the title change as a fifth case of the album retag, its "In both" (stale since `153`) becomes "In every case", and its "nothing is renamed" now points at the seventh. The article gains three checks for it. This reverses, for this one case, `128`/`154`'s "an album's folder never moves". MINOR: a new exception under an existing article. |
| 1.20.0 | 2026-12-13 | Article XII's fourth exception widened, ratified alongside `163-music-late-enrichment-retag` (NFR-2): `api` also starts the album retag by itself when an album that had a track filed without its MusicBrainz identity later holds a release, for that album only, in the name of its earliest owner, once it is idle. Same bounds as the owner's retag: audio never touched, adopted files never touched, not atomic, checks before and after. The Check extends the owed-retag sweep's trigger to the stored `filedWithoutIdentityAt` mark. MINOR: a new case of in-place library write under an existing exception. |
| 1.21.0 | 2026-12-14 | Article XII's fourth exception widened, ratified alongside `168-music-artist-merge` (NFR-3): `api` also starts the album retag by itself for an album an automatic artist merge moved onto the surviving artist row, so the filed tracks' artist tags read the survivor's identity. Only albums with a filed track, only when idle, in the earliest owner's name, through the existing owed-retag mark. The merge moves no folder and the retag touches no audio and no adopted file. The fourth exception's Check names the new mark writer. The article's core is unchanged. |
| 1.22.0 | 2026-12-17 | Article XII's seventh exception widened, ratified alongside `171-music-compilation-folder-move` (NFR-1): an owner's compilation switch may also rename a music album's library folder to a different parent, only between `music_compilations_folder` and the album artist's folder (both direct children of the music folder), keeping the folder's own name. Still one directory `rename`, never replacing a path, never across filesystems, no file inside touched; it may create the missing parent with one `mkdir` and never removes a parent. `setMusicAlbumCompilation` becomes the second creator of rename work, the job stays the one place that renames a library folder, and the fourth exception's compilation-switch case runs after that move. MINOR: a widened exception. |
| 1.22.1 | 2026-12-17 | Article XII's fifth exception, Check only, ratified alongside `172-music-disc-upload` (spec Amendment 0.2.0, item 4): the list of entry points that create clean items now also names `161`'s `setMusicAlbumDiscYoutubePlaylist`, `170`'s `startMusicTrackUpload` and `setMusicTrackYoutube`, and `172`'s `startMusicDiscUpload` closed by `finishMusicAlbumUpload`. The first three already created items and were missing from the list; the fourth is new. No new kind of library deletion, and the exception's text is unchanged. PATCH. |
| 1.22.2 | 2026-12-17 | Article XII's fourth exception, Check only, ratified alongside `173-music-track-edit` (NFR-2): the list of paths that create retag items now also names `169`'s `setMusicReadableNames`, which already did and was missing, and `173`'s `setMusicTrackDetails`, which is new. Both refuse a non-owner and owe a retag only for a filed, non-adopted track whose tags change. No new kind of in-place library write, and the exception's text is unchanged. PATCH. |
| 1.23.0 | 2026-12-17 | Article XII's seventh exception widened, ratified alongside `173-music-track-edit` v0.2.0 (NFR-2b): an owner's save or reset of a music track's title may rename that one filed, not adopted, track file inside its own folder, keeping its number prefix and extension, after the tags are written and the audio verified unchanged, never replacing a path and never across filesystems. This replaces "track file names never change". The exception gains two checks. MINOR: a widened exception. |
| 1.24.0 | 2026-12-17 | Article XII's fourth exception widened, ratified alongside `174-music-album-cover` (NFR-1): an album owner's upload or reset of the album's own cover (`setMusicAlbumCover`) marks the album owed a retag in that owner's name, and the owed-retag sweep rewrites its filed tracks' embedded cover and tags in place, only for an album holding a filed, non-adopted track. The exception's case list goes from seven to eight and its Check names `setMusicAlbumCover`. MINOR: a widened exception. |
| 1.25.0 | 2026-12-23 | Article XII's first exception (replacing a library `.mkv` with its verified remux) gains a fourth case, ratified alongside `105-subtitle-translation` (NFR-1): one of a title's owners requests the translation of a subtitle for that one film or episode, from its button or together with an upload. The request is the consent, and administrator rights are not required. The translation is appended as a new track and replaces none. The second exception (deleting embedded sidecars) stays administrator-only, because `api` stages the translation in the downloads root. The caller Check now admits `subtitle-translation/` as a caller of `embedStaged` and names the mutations that may create a translation. MINOR: a widened exception. |
| 1.26.0 | 2026-12-24 | Article XII's fourth exception widened, ratified alongside `178-music-r128-gain` (NFR-3): `api` also starts an album gain by itself once a filing completes an album, writing only the loudness tags of files Perceptor filed, in place, after every file of the album passed the checks. Its Check names the one path that creates runs and the new writer, `writeAlbumGain`. |
| 1.27.0 | 2026-12-31 | Article XII's fourth exception widened, ratified alongside `182-music-album-one-cover` (NFR-1): `api` also starts an album retag by itself once a filing left the album's filed, non-adopted tracks with different embedded pictures. Only a filing marks the album, so a file that cannot be written never causes a repeated retag. Its Check names the new mark. MINOR: a widened exception. |
