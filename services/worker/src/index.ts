import { UnrecoverableError, Worker, type Job } from 'bullmq';
import Redis from 'ioredis';
import {
  PROCESS_QUEUE,
  SOURCE_READY_JOB,
  ENCODE_QUEUE,
  ENCODE_JOB,
  ENCODE_CANCEL_CHANNEL,
  SUBTITLE_EMBED_QUEUE,
  SUBTITLE_EMBED_JOB,
  SUBTITLE_SYNC_QUEUE,
  SUBTITLE_PROBE_QUEUE,
  SUBTITLE_PROBE_JOB,
  LIBRARY_PROBE_QUEUE,
  LIBRARY_PROBE_JOB,
  LIBRARY_TAGS_QUEUE,
  LIBRARY_TAGS_JOB,
  SUBTITLE_SYNC_JOB,
  SUBTITLE_EMBED_SYNC_JOB,
  MUSIC_CONVERT_QUEUE,
  MUSIC_CONVERT_JOB,
  MUSIC_CONVERT_CANCEL_CHANNEL,
  MUSIC_FILE_JOB,
  MUSIC_TORRENT_SCAN_JOB,
  MUSIC_RETAG_JOB,
  MUSIC_COVER_CHECK_JOB,
  MUSIC_ALBUM_RENAME_JOB,
  MUSIC_CLEAN_JOB,
  MUSIC_DEVICE_REBUILD_JOB,
  SUBTITLE_TRANSLATION_QUEUE,
  SUBTITLE_TRANSLATION_STAGE_JOB,
  MUSIC_ALBUM_GAIN_JOB,
} from './queue/types';
import type {
  SourceReadyJob,
  EncodeJob,
  EncodeCancelMessage,
  SubtitleEmbedJob,
  SubtitleSyncJob,
  SubtitleEmbedSyncJob,
  SubtitleProbeJob,
  LibraryProbeJob,
  LibraryTagsJob,
  MusicConvertJob,
  MusicConvertCancelMessage,
  MusicFileJob,
  MusicTorrentScanJob,
  MusicRetagJob,
  MusicCoverCheckJob,
  MusicAlbumRenameJob,
  MusicCleanJob,
  MusicDeviceRebuildJob,
  SubtitleTranslationJob,
  MusicAlbumGainJob,
} from './queue/types';
import { handleSourceReady } from './jobs/source-ready.job';
import { handleEncode } from './jobs/encode.job';
import { handleSubtitleEmbed } from './jobs/subtitle-embed.job';
import { handleSubtitleSync } from './jobs/subtitle-sync.job';
import { handleSubtitleEmbedSync } from './jobs/subtitle-embed-sync.job';
import { handleSubtitleProbe } from './jobs/subtitle-probe.job';
import { handleLibraryProbe } from './jobs/library-probe.job';
import { handleStageSource } from './jobs/subtitle-translation.job';
import { handleLibraryTags } from './jobs/library-tags.job';
import { handleMusicConvert } from './jobs/music-convert.job';
import { handleMusicFile } from './jobs/music-file.job';
import { handleMusicTorrentScan } from './jobs/music-torrent-scan.job';
import { handleMusicRetag } from './jobs/music-retag.job';
import { handleMusicCoverCheck } from './jobs/music-cover-check.job';
import { handleMusicAlbumRename } from './jobs/music-album-rename.job';
import { handleMusicClean } from './jobs/music-clean.job';
import { handleMusicAlbumGain } from './jobs/music-album-gain.job';
import { handleMusicDeviceRebuild } from './jobs/music-device-rebuild.job';
import { cancelEncode, musicConvertCancellation } from './encode/cancellation';
import { VERDICT_CALL_TIMEOUT_MS, installVerdictStore } from './encode/verdict-store';
import {
  LEASE_RENEW_INTERVAL_MS,
  acquireWorkerLease,
  leaseTickMessage,
  maintainWorkerLease,
  newLeaseId,
  releaseWorkerLease,
  type LeaseTick,
} from './lease/worker-lease';
import { reportEncodeWorkerStarted } from './api/encode-worker-started';
import { deliverReport } from './api/deliver-report';
import { fetchGraphQL } from './api/graphql-client';
import { ERROR_ENCODE_UNEXPECTED } from './i18n/error-keys';
import { renderMessage } from './i18n/messages.en';

process.umask(0o002);

const connection = {
  host: process.env.REDIS_HOST ?? 'redis',
  port: Number(process.env.REDIS_PORT ?? 6379),
};

// Spec 017, REQ-1 NFR-1
async function main() {
  // The gate comes before the announcement, not after: announcing is itself the
  // destructive act, so a second instance must be turned away while it still
  // has done nothing.

  // Spec 054, NFR-4
  const leaseClient = new Redis(connection);
  const leaseId = newLeaseId();
  const leaseAcquired = await acquireWorkerLease(leaseClient, leaseId, {
    onWait: (holder) =>
      console.log(`[worker] worker lease held by ${holder ?? 'another instance'}, retrying`),
  });

  if (!leaseAcquired) {
    console.error(
      '[worker] another worker already holds the singleton lease: Perceptor runs exactly one ' +
        'worker container, and a second one would reconcile the first one\'s live encodes. Exiting.',
    );
    await leaseClient.quit();
    process.exit(1);
  }

  // A failed renewal is logged, never fatal: a Redis blip is not worth killing a
  // multi-hour encode over, and an api unreachable through the same outage would
  // not be reconciling anything either.

  // Spec 054, NFR-4
  let lastLeaseOutcome: LeaseTick['outcome'] | null = null;
  const leaseRenewal = setInterval(() => {
    void maintainWorkerLease(leaseClient, leaseId)
      .then((tick) => {
        const message = leaseTickMessage(lastLeaseOutcome, tick);
        if (message) console.error(message);
        lastLeaseOutcome = tick.outcome;
      })
      .catch((err) => {
        console.error('[worker] worker lease renewal failed:', err);
      });
  }, LEASE_RENEW_INTERVAL_MS);
  leaseRenewal.unref();

  // Spec 054, REQ-1 NFR-4
  const reconciledCount = await deliverReport('encodeWorkerStarted', () =>
    reportEncodeWorkerStarted(),
  );
  console.log(`[worker] encodeWorkerStarted: reconciled ${reconciledCount} orphaned job(s)`);

  // Spec 111, NFR-3
  const verdictClient = new Redis({
    ...connection,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    commandTimeout: VERDICT_CALL_TIMEOUT_MS,
  });
  verdictClient.on('error', (err) => {
    console.warn(`[verdict] redis client error: ${err.message}`);
  });
  installVerdictStore(verdictClient);

  const scanWorker = new Worker<SourceReadyJob>(
    PROCESS_QUEUE,
    async (job) => {
      if (job.name !== SOURCE_READY_JOB) {
        console.log(`[worker] unknown job ${job.name}, ignoring`);
        return;
      }

      await handleSourceReady(job);
    },
    {
      connection,
      concurrency: 1,
    },
  );

  const encodeWorker = new Worker<EncodeJob>(
    ENCODE_QUEUE,
    async (job) => {
      if (job.name !== ENCODE_JOB) {
        console.log(`[worker] unknown job ${job.name}, ignoring`);
        return;
      }

      await handleEncode(job);
    },
    {
      connection,
      concurrency: 1,
    },
  );

  // Spec 101, REQ-10
  const subtitleEmbedWorker = new Worker<SubtitleEmbedJob>(
    SUBTITLE_EMBED_QUEUE,
    async (job) => {
      if (job.name !== SUBTITLE_EMBED_JOB) {
        console.log(`[worker] unknown job ${job.name}, ignoring`);
        return;
      }

      await handleSubtitleEmbed(job);
    },
    {
      connection,
      concurrency: 1,
    },
  );

  // Spec 047, REQ-4
  const cancelSubscriber = new Redis(connection);
  await cancelSubscriber.subscribe(ENCODE_CANCEL_CHANNEL);

  cancelSubscriber.on('message', (_channel, message) => {
    let parsed: EncodeCancelMessage;
    try {
      parsed = JSON.parse(message) as EncodeCancelMessage;
      if (typeof parsed.processJobId !== 'number') {
        throw new Error('processJobId is not a number');
      }
    } catch (err) {
      console.error(`[worker] malformed cancellation message, discarding: ${message}`, err);
      return;
    }

    const cancelled = cancelEncode(parsed.processJobId);
    if (cancelled) {
      console.log(`[worker] cancellation applied to processJob ${parsed.processJobId}`);
    } else {
      console.log(`[worker] cancellation received for ${parsed.processJobId}, not running here`);
    }
  });

  scanWorker.on('completed', (job) => {
    console.log(`[worker] completed ${job.id}`);
  });

  // Spec 103, REQ-10
  const subtitleSyncWorker = new Worker<SubtitleSyncJob | SubtitleEmbedSyncJob>(
    SUBTITLE_SYNC_QUEUE,
    async (job) => {
      // Spec 113, T009
      if (job.name === SUBTITLE_EMBED_SYNC_JOB) {
        await handleSubtitleEmbedSync(job as Job<SubtitleEmbedSyncJob>);
        return;
      }
      if (job.name !== SUBTITLE_SYNC_JOB) {
        console.log(`[worker] unknown job ${job.name}, ignoring`);
        return;
      }

      await handleSubtitleSync(job as Job<SubtitleSyncJob>);
    },
    {
      connection,
      concurrency: 1,
    },
  );

  // Spec 107, T012
  const subtitleProbeWorker = new Worker<SubtitleProbeJob>(
    SUBTITLE_PROBE_QUEUE,
    async (job) => {
      if (job.name !== SUBTITLE_PROBE_JOB) {
        console.log(`[worker] unknown job ${job.name}, ignoring`);
        return;
      }

      await handleSubtitleProbe(job);
    },
    {
      connection,
      concurrency: 1,
    },
  );

  // Spec 108, T008
  const libraryProbeWorker = new Worker<LibraryProbeJob>(
    LIBRARY_PROBE_QUEUE,
    async (job) => {
      if (job.name !== LIBRARY_PROBE_JOB) {
        console.log(`[worker] unknown job ${job.name}, ignoring`);
        return;
      }

      await handleLibraryProbe(job);
    },
    {
      connection,
      concurrency: 1,
    },
  );

  // Spec 105, REQ-11
  const subtitleTranslationWorker = new Worker<SubtitleTranslationJob>(
    SUBTITLE_TRANSLATION_QUEUE,
    async (job) => {
      if (job.name !== SUBTITLE_TRANSLATION_STAGE_JOB) {
        console.log(`[worker] unknown job ${job.name}, ignoring`);
        return;
      }

      await handleStageSource(job);
    },
    {
      connection,
      concurrency: 1,
    },
  );

  // Spec 123, REQ-17
  const libraryTagsWorker = new Worker<LibraryTagsJob>(
    LIBRARY_TAGS_QUEUE,
    async (job) => {
      if (job.name !== LIBRARY_TAGS_JOB) {
        console.log(`[worker] unknown job ${job.name}, ignoring`);
        return;
      }

      await handleLibraryTags(job);
    },
    {
      connection,
      concurrency: 1,
    },
  );

  // Spec 127, REQ-11 NFR-4 T011; Spec 128, REQ-2 NFR-1 T015; Spec 131, REQ-7 NFR-3 T012; Spec 144, REQ-5 REQ-19 NFR-3; Spec 146, NFR-1; Spec 156, REQ-7; Spec 178, REQ-6; Spec 182, REQ-7
  const musicConvertWorker = new Worker<
    | MusicConvertJob
    | MusicFileJob
    | MusicTorrentScanJob
    | MusicRetagJob
    | MusicCoverCheckJob
    | MusicAlbumRenameJob
    | MusicCleanJob
    | MusicDeviceRebuildJob
    | MusicAlbumGainJob
  >(
    MUSIC_CONVERT_QUEUE,
    async (job) => {
      if (job.name === MUSIC_CONVERT_JOB) {
        await handleMusicConvert(job as Job<MusicConvertJob>);
        return;
      }
      if (job.name === MUSIC_FILE_JOB) {
        await handleMusicFile(job as Job<MusicFileJob>);
        return;
      }
      if (job.name === MUSIC_TORRENT_SCAN_JOB) {
        await handleMusicTorrentScan(job as Job<MusicTorrentScanJob>);
        return;
      }
      if (job.name === MUSIC_RETAG_JOB) {
        await handleMusicRetag(job as Job<MusicRetagJob>);
        return;
      }
      if (job.name === MUSIC_COVER_CHECK_JOB) {
        await handleMusicCoverCheck(job as Job<MusicCoverCheckJob>);
        return;
      }
      if (job.name === MUSIC_ALBUM_RENAME_JOB) {
        await handleMusicAlbumRename(job as Job<MusicAlbumRenameJob>);
        return;
      }
      if (job.name === MUSIC_CLEAN_JOB) {
        await handleMusicClean(job as Job<MusicCleanJob>);
        return;
      }
      if (job.name === MUSIC_ALBUM_GAIN_JOB) {
        await handleMusicAlbumGain(job as Job<MusicAlbumGainJob>);
        return;
      }
      if (job.name === MUSIC_DEVICE_REBUILD_JOB) {
        await handleMusicDeviceRebuild(job as Job<MusicDeviceRebuildJob>);
        return;
      }
      console.log(`[worker] unknown job ${job.name}, ignoring`);
    },
    {
      connection,
      concurrency: 1,
    },
  );

  // Spec 127, REQ-11 T011
  const musicConvertCancelSubscriber = new Redis(connection);
  await musicConvertCancelSubscriber.subscribe(MUSIC_CONVERT_CANCEL_CHANNEL);

  musicConvertCancelSubscriber.on('message', (_channel, message) => {
    let parsed: MusicConvertCancelMessage;
    try {
      parsed = JSON.parse(message) as MusicConvertCancelMessage;
      if (typeof parsed?.trackDownloadId !== 'number') {
        throw new Error('trackDownloadId is not a number');
      }
    } catch (err) {
      console.error(`[worker] malformed music conversion cancellation, discarding: ${message}`, err);
      return;
    }

    const cancelled = musicConvertCancellation.cancel(parsed.trackDownloadId);
    if (cancelled) {
      console.log(`[worker] cancellation applied to music conversion ${parsed.trackDownloadId}`);
    } else {
      console.log(
        `[worker] music conversion cancellation received for ${parsed.trackDownloadId}, not running here`,
      );
    }
  });

  scanWorker.on('failed', (job, err) => {
    console.error(`[worker] failed ${job?.id}:`, err);
  });

  subtitleEmbedWorker.on('failed', (job, err) => {
    console.error(`[worker] subtitle embed failed ${job?.id}:`, err);
  });

  subtitleSyncWorker.on('failed', (job, err) => {
    console.error(`[worker] subtitle sync failed ${job?.id}:`, err);
  });

  subtitleProbeWorker.on('failed', (job, err) => {
    console.error(`[worker] subtitle probe failed ${job?.id}:`, err);
  });

  libraryProbeWorker.on('failed', (job, err) => {
    console.error(`[worker] library probe failed ${job?.id}:`, err);
  });

  subtitleTranslationWorker.on('failed', (job, err) => {
    console.error(`[worker] subtitle translation failed ${job?.id}:`, err);
  });

  libraryTagsWorker.on('failed', (job, err) => {
    console.error(`[worker] library tags failed ${job?.id}:`, err);
  });

  musicConvertWorker.on('failed', (job, err) => {
    console.error(`[worker] music conversion failed ${job?.id}:`, err);
  });

  encodeWorker.on('completed', (job) => {
    console.log(`[worker] encode completed ${job.id}`);
  });

  encodeWorker.on('failed', (job, err) => {
    console.error(`[worker] encode failed ${job?.id}:`, err);

    // Spec 054, REQ-10 REQ-8
    if (err instanceof UnrecoverableError) return;
    if (!job) return;

    const attempts = job.opts.attempts ?? 1;
    if (job.attemptsMade < attempts) return;

    const detail = err instanceof Error ? err.message : String(err);
    const errorKey = ERROR_ENCODE_UNEXPECTED;
    const errorMessage = renderMessage(errorKey, { detail });

    void deliverReport(`encodeFailed(exhausted:${job.data.processJobId})`, () =>
      fetchGraphQL(
        `mutation ($id: Int!, $key: String!, $params: String, $msg: String!) {
          encodeFailed(processJobId: $id, errorKey: $key, errorParams: $params, errorMessage: $msg)
        }`,
        {
          id: job.data.processJobId,
          key: errorKey,
          params: JSON.stringify({ detail }),
          msg: errorMessage,
        },
      ),
    ).catch((reportErr) => {
      console.error(
        `[worker] could not report encodeFailed for exhausted retries (${job.data.processJobId}):`,
        reportErr,
      );
    });
  });

  process.on('SIGTERM', () => {
    void scanWorker.close();
    void encodeWorker.close();
    void subtitleEmbedWorker.close();
    void subtitleSyncWorker.close();
    void subtitleProbeWorker.close();
    void libraryProbeWorker.close();
    void subtitleTranslationWorker.close();
    void libraryTagsWorker.close();
    void musicConvertWorker.close();
    void cancelSubscriber.quit();
    void musicConvertCancelSubscriber.quit();
    // Spec 111, NFR-3
    installVerdictStore(null);
    void verdictClient.quit().catch(() => verdictClient.disconnect());

    // Releasing on the way out is what makes an orderly restart instant instead
    // of waiting out the TTL.

    // Spec 054, NFR-4
    clearInterval(leaseRenewal);
    void releaseWorkerLease(leaseClient, leaseId).finally(() => leaseClient.quit());
  });

  console.log('[worker] listening on queue', PROCESS_QUEUE);
  console.log('[worker] listening on queue', ENCODE_QUEUE);
  console.log('[worker] listening on queue', SUBTITLE_EMBED_QUEUE);
  console.log('[worker] listening on queue', SUBTITLE_SYNC_QUEUE);
  console.log('[worker] listening on queue', SUBTITLE_PROBE_QUEUE);
  console.log('[worker] listening on queue', LIBRARY_PROBE_QUEUE);
  console.log('[worker] listening on queue', SUBTITLE_TRANSLATION_QUEUE);
  console.log('[worker] listening on queue', LIBRARY_TAGS_QUEUE);
  console.log('[worker] listening on queue', MUSIC_CONVERT_QUEUE);
  console.log('[worker] listening on channel', ENCODE_CANCEL_CHANNEL);
  console.log('[worker] listening on channel', MUSIC_CONVERT_CANCEL_CHANNEL);
}

main().catch((error) => {
  console.error('[worker] fatal error during bootstrap:', error);
  process.exit(1);
});
