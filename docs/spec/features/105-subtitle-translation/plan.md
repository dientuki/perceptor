---
title: Subtitle Translation and Adaptation — Implementation Plan
spec_version: 0.9.0
last_updated: 2026-12-23
status: Implemented
---

# PLAN: Subtitle Translation and Adaptation (`plan.md`)

## Approach

Three concerns, each reusing a seam that already exists.

1. **An Ollama client in `api`** (`services/api/src/clients/llm/`), beside the TMDB / indexer /
   torrent / OpenSubtitles clients. One wire protocol, `/api/chat`, over Node's own `http`/`https`
   (NFR-4). The client knows one call, "send these numbered texts
   with this prompt, return the raw answer or throw a keyed `LlmError`". Administration (providers,
   models, the "Probar" test) is a new `llm/` module in `api`. There is no secret anywhere (REQ-5).

2. **The translation lifecycle in `api`** (`services/api/src/subtitle-translation/`), modelled on
   `103`'s `subtitle-search/`: a row per request, a driver, an `api`-internal BullMQ queue for the
   long step, and a staging directory under the downloads root. The driver is a small state
   machine over `QUEUED → EXTRACTING → TRANSLATING → EMBEDDING → COMPLETED | FAILED`. **The worker
   gains one job**: extract the chosen track from the `.mkv` (it has FFmpeg). The result goes into the
   file through the existing `embedStaged` and `subtitle-embed` job, untouched. Taking the SRT apart,
   every model call, the check of each answer and building the SRT again stay in `api`.

3. **Sources ride on `108`'s read.** `library-probe` already opens the file, so it also reports each embedded
   subtitle track (REQ-17) and `api` stores them on the title. The modal opens instantly and works with no
   media server at all.

4. **An upload is embedded by `124` and then translated** (REQ-19). The translation row is created with that
   embed, waits for it, and starts from `api`'s own copy of the text with the embed's final offset applied.

**Alternatives rejected**
- *Translating the uploaded track after re-reading the `.mkv`.* It would need the follow-up library read to
  arrive and a guess at the new track's ordinal; that read is best effort and may never come.
- *One remux with both subtitles at the end.* The uploaded one would wait an hour for the translation, and be
  lost with it if the model failed.
- *A worker job of its own for the result.* It would be a second way to remux a library file.
- *Model calls in the worker.* `api` already owns external HTTP clients, and the worker would need the
  provider rows and a second copy of REQ-9's mapping.
- *Sending SRT and parsing SRT back* (0.4.0's design). The model could move or drop a cue; with
  numbered texts it cannot touch a timing at all.
- *Global `fetch` for the client.* It gives up after 5 minutes without response headers, and a
  non-streamed Ollama answer sends none until it is done. Streaming would only move the same limit to
  prompt processing and model load.
- *Listing sources with a live `ffprobe` on request.* `api` has no ffprobe and the worker queue
  would sit in the request path; `108`'s stored read costs nothing at request time.
- *Settings keys for the connection.* Providers and models are a variable-length list; the Settings
  catalog is a flat key/value list.

**Reused, not rewritten**
- `LibraryLocationService.locate` + `SubtitleEmbedService.assertUsableMkv` — library path resolution and
  the `.mkv`-inside-library guard, as `SubtitleSearchRequestService` (`106`/`107`) uses them.
- `SubtitleEmbedService.embedStaged` (`103`/`124`) — writes the result, with its verification, busy guard,
  notification and follow-up library read.
- `StagingDirectory` (`media-roots/staging-directory.ts`) — staging write, removal and sweep; already
  shared by `103` and `124`.
- `ProcessJobsService.reconcileOrphanedEncodes` (`054`) — the worker-boot signal that fails interrupted worker-side stages.
- Worker: `getMetadata`, `runFfmpegCapture`, `deliverReport`, `normalizeIso3`, `embeddedLanguages`.
- Web: `SearchSubtitlesButton`, `EmbedSubtitlesModal`, the `subtitle-providers/` panel and its actions
  (`121`: the Settings → Subtítulos tab, outside the form's Save, where the translation section goes), `translateErrorKey`.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `orch` | The constitution amendment (NFR-1), ratified before any service starts. |
| 1 | `api` | Owns the migration and the whole contract; `worker` and `web` have nothing to call or render until the schema exists. Includes the `108` changes (`libraryProbeCompleted.subtitleSources`, backfill predicate) because `worker`'s probe change is useless until `api` accepts the argument. |
| 2a | `worker` | Can start once step 1's schema is generated (`schema.gql`): the staging job and the per-track report. |
| 2b | `web` | Can start at the same moment as 2a: Settings section, modal, button, poll, the upload dialog's select. No dependency on the worker until the manual pass. |
| 3 | `orch` | `docs/spec/graphql-contract.md` delta, `history.md`. No code. |
| 4 | verify | Full manual pass needs all three running. |

**Parallelism.** 2a and 2b are independent of each other and run in parallel after step 1. Step 1
itself is internally serial at its start (schema + migration first) but its `clients/llm/` and
`llm/` admin work does not depend on the translation lifecycle, so an implementer may build them in
either order.

**Rollout ordering at runtime** (no flag): `api` first, then `worker`. A new `api` with an old
`worker` is safe — `subtitleSources` is optional (the stored sources stay null, the modal says "not
read yet") and no translation job is consumed. A new `worker` with an old `api` fails on the unknown
argument; the three services ship under one `PERCEPTOR_TAG` anyway.

## Contract Freeze

`## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an implementer
will want to change and must not:

- **`libraryProbeCompleted.subtitleSources` is optional.** An absent argument leaves the stored
  sources untouched. Do not make it required "since the worker always sends it".
- **`SubtitleTranslationSource.languageIso3` is nullable and `id` opaque.** A source with no
  language is listed but not requestable. `id` is built by `api`; `web` sends it back unchanged and
  never parses it.
- **`movieTranslationSources` / `episodeTranslationSources` return `null`, not `[]`, for a file that
  was never read.** `web` renders the "not read yet" line on `null` and "no translatable
  subtitles" on `[]`.
- **`subtitleTranslation(id)` exists only for REQ-16's poll.** It is not a general listing; do not
  grow it.
- **No cancel mutation, no resume, no per-batch partial results** (Out of Scope).
- **`LlmProviderKind` has one value and stays an enum**, and `kind` stays in the input. It is the seam the
  public-service and own-container specs will use. Do not drop it, and do not add values.
- **`baseUrl` is admin-only.** It never appears in an error message or a stored key.
- **Model and mode are not exposed to users.** `api` stores both on the row; do not add them back to
  `SubtitleTranslation`.
- **The `subtitle-embed` queue and its details do not change.** The worker cannot tell a translation from an
  upload except by its `provider` string, which it writes verbatim.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, re-brief `api`, `worker`
and `web` (Constitution, Article VIII).

## Migrations

Owned by `api`. One migration, `add_llm_providers_and_subtitle_translation`, via
`bin/npm api run prisma:migrate`:

1. Create `LlmProviderKind`, `SubtitleTranslationMode`, `SubtitleTranslationStatus` enums, tables
   `llm_providers`, `llm_models` (unique `providerId`+`model`, cascade on provider), and
   `subtitle_translations` (movie/episode cascade, `requestedById`, `modelId`, `uploadEmbedId` and `resultEmbedId` `SetNull`, index
   on `status` for the dispatcher).
2. Add nullable `fileSubtitleSources Json?` to `movies` and `episodes`.
3. No data backfill statement. `108`'s boot pass, whose predicate this feature widens to
   `fileSubtitleSources IS NULL AND <has a file>`, fills the column for every existing title on the
   first boot after the migration. Verified in the manual pass: right after the first boot,
   `select count(*) from movies where file_path is not null and file_subtitle_sources is null`
   drains to the number of unreadable files.

Reversibility: dropping the three tables and two columns is lossless for everything except the
providers and models an administrator typed. Nothing existing reads the new columns.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A model merges, splits, drops or renumbers texts | A line shows another line's text; no error anywhere | REQ-8's check on `n` (same values, same order, non-empty `t`) before an array is accepted, then halving. Unit tests with missing, extra, swapped and empty items. |
| A model answers with the right `n` and the wrong text | A wrong or shifted line; the check cannot see it | Accepted limit, stated in the spec. The source track always stays; a bad result is replaced by an upload with "Reemplazar". |
| Ollama silently cuts the prompt to its default context | The model translates without the rules, or without the last texts | `num_ctx` is always sent (REQ-8). A test asserts it is in the request body. |
| The HTTP client gives up before REQ-9's timeout | On a slow server every array fails as `provider_unavailable` after 5 minutes, retried forever by hand | Node `http`/`https` with our own timer, never global `fetch`. A test with a server that delays its headers asserts the client's own limit is the one that fires. |
| Rebuilding loses text or formatting | Dialogue collapses into one line, position tags vanish, a `<3` is eaten as a tag | The identity test: apart and together again with unchanged texts gives the same bytes. Only known tags are stripped. |
| A stale worker report moves a row it no longer owns | A late `subtitleTranslationSourceStaged` from a retried BullMQ job restarts a row that was already failed `interrupted` | Every worker mutation is a guarded `updateMany` on the expected status and returns `false` otherwise; the worker abandons silently on `false`. BullMQ jobs use `attempts: 1`. Tested. |
| The file was replaced while the model worked | A track with another cut's timings enters the new file, with no error | Before `embedStaged`, compare with any `ProcessJob` of the title completed after the request → `file_gone`. Tested. |
| The title is busy when the text is ready | An hour of work is thrown away, or the row waits forever | Retry every minute, at most 30 minutes, then `embed_busy`; the text stays staged meanwhile. Tested. |
| An embed ends and its translation is not told | `WAITING_EMBED`/`EMBEDDING` forever, and the title refuses every new translation | One `settleEmbeds()` that reads the embed's status, called after every terminal embed write, on the worker's boot signal, at `api` boot and by `dispatchNext()`. Tested per path. |
| The result is embedded twice | Two equal `Latino` tracks | `resultEmbedId` is written in the `stage` callback, before the remux is queued; a row that has one never calls `embedStaged` again. Tested. |
| Library file replaced between request and extraction | A different file's track at that ordinal is translated | The worker re-validates ordinal + language + that it is a text, non-forced subtitle stream before extracting (REQ-11) and `api` compares the stored `libraryPath` at write time; AC-14. |
| The offset is applied twice or not at all | A translated track out of sync, with no error | The shifted text goes to a second file; the uploaded copy is never rewritten. Tested with a settle repeated after a crash. |
| Two models in use | Which one runs is undefined | `useLlmModel` clears and sets in one transaction; tested. |
| Two translations run at once | Two long jobs share one local Ollama box; a worker reconcile fails the wrong row | One-at-a-time is a database invariant (the dispatcher refuses to start a QUEUED row while another is active), not a queue-concurrency accident; tested. |
| Spec 108's backfill predicate widened too far | Every boot re-queues a read for every unreadable file forever | The predicate stays `has a file AND sources IS NULL`; a read that fails leaves it null by design (same posture as `108` NFR-3); documented, bounded by the number of unreadable files. |

## Verification

```bash
bin/npm api run prisma:migrate
bin/cli api npx --no tsc --noEmit
bin/npm api run test
bin/npm worker run test
bin/cli worker npx --no tsc --noEmit
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments api && bin/comments worker && bin/comments web
bin/audit api
```

Then the manual pass, mapped to the acceptance criteria. It needs an Ollama reachable at a LAN address
with a pulled model; `OLLAMA_HOST=0.0.0.0` if it runs on the Docker host (NFR-5):

1. Settings → Subtítulos, translation section (AC-1/2/3/4): the type select disabled on `PC local`, a bad URL refused, a real one listed, "Probar" on a good model,
   on a missing one and with Ollama stopped; change the model in use; disable its provider and see the button vanish.
2. Film with an embedded English SRT track and a PGS track (AC-5/6): button present, only the SRT
   offered, no model or mode shown; leave the page and come back; the `.mkv` gains a Spanish
   track, Jellyfin lists it, the subtitle box shows `SPA` and no loose file is left.
3. Episode with an embedded Castilian track → `es-419` (AC-7): the `.mkv` has the
   Castilian track and `Latino`; Plex and Jellyfin list both.
4. Failure paths (AC-8 … AC-12, AC-14): second request while one runs; a stub server answering
   with one text fewer; restart `api` during `TRANSLATING`, restart
   `worker` during `EXTRACTING` and during the final remux; start a download while it translates; swap the
   `.mkv` between request and extraction.
5. `select count(*) …` from Migrations step 3 after the first boot.
6. A feature film and an English → Spanish `TRANSLATE` run, neither measured yet: record the time, the
   number of halvings and the constants used in `docs/spec/history.md`.

7. Upload dialog (AC-15/16): `No traducir`; a manual offset with `es-419` (both tracks end up in the file); a
   rejected automatic offset; "Reemplazar" with a translation; an upload while a translation runs.

If an acceptance criterion in `spec.md` cannot be reached from this list, this section is the
incomplete one.
