import { Worker, type Job } from 'bullmq';
import Redis from 'ioredis';
import { musicServiceStarted } from './api/music-reports';
import { clearCookiesDir, COOKIES_DIR } from './download/cookies-file';
import { activeYoutubeStub, YTDLP_PATH } from './download/run-ytdlp';
import { cancelAllDownloads, cancelDownload, parseCancelTarget } from './jobs/cancellation';
import { handleMusicDiscVideo } from './jobs/music-disc-video.job';
import { handleMusicTrack } from './jobs/music-track.job';
import { handleYoutubePlaylist } from './jobs/youtube-playlist.job';
import {
  LEASE_RENEW_INTERVAL_MS,
  acquireMusicLease,
  newLeaseId,
  releaseMusicLease,
  renewMusicLease,
} from './lease/music-lease';
import { YOUTUBE_REQUEST_GAP_MS } from './pacing';
import {
  MUSIC_CANCEL_CHANNEL,
  MUSIC_DISC_VIDEO_JOB,
  MUSIC_QUEUE,
  MUSIC_TRACK_JOB,
  MUSIC_YOUTUBE_PLAYLIST_JOB,
  type MusicCancelMessage,
  type MusicDiscVideoJob,
  type MusicTrackJob,
  type MusicYoutubePlaylistJob,
} from './queue/types';
import { readYtDlpVersion } from './version';

process.umask(0o002);

const connection = {
  host: process.env.REDIS_HOST ?? 'redis',
  port: Number(process.env.REDIS_PORT ?? 6379),
};

// Spec 126, REQ-12 NFR-1 NFR-2 NFR-3
async function main() {
  await clearCookiesDir();
  console.log(`[music] cleared ${COOKIES_DIR}`);

  const leaseClient = new Redis(connection);
  const leaseId = newLeaseId();
  const leaseAcquired = await acquireMusicLease(leaseClient, leaseId, {
    onWait: (holder) => console.log(`[music] music lease held by ${holder ?? 'another instance'}, retrying`),
  });
  if (!leaseAcquired) {
    console.error(
      '[music] another music service already holds the singleton lease: Perceptor runs exactly one ' +
        "music container, and a second one would requeue the first one's live download. Exiting.",
    );
    await leaseClient.quit();
    process.exit(1);
  }
  console.log(`[music] lease ${leaseId} taken`);

  const leaseRenewal = setInterval(() => {
    void renewMusicLease(leaseClient, leaseId)
      .then((renewed) => {
        if (!renewed) console.error('[music] music lease renewal rejected, this instance no longer holds it');
      })
      .catch((err) => {
        console.error('[music] music lease renewal failed:', err);
      });
  }, LEASE_RENEW_INTERVAL_MS);
  leaseRenewal.unref();

  const ytDlpVersion = await readYtDlpVersion();
  console.log(`[music] yt-dlp ${ytDlpVersion} at ${YTDLP_PATH}`);

  const requeued = await musicServiceStarted(ytDlpVersion);
  console.log(`[music] musicServiceStarted acknowledged: requeued ${requeued} orphaned track download(s)`);

  const stub = activeYoutubeStub();
  if (stub !== null) console.warn(`[music] MUSIC_YOUTUBE_STUB=${stub}: yt-dlp is not spawned, every download answers a bot check`);

  const worker = new Worker<MusicTrackJob | MusicYoutubePlaylistJob | MusicDiscVideoJob>(
    MUSIC_QUEUE,
    async (job) => {
      // Spec 161, NFR-4
      if (job.name === MUSIC_YOUTUBE_PLAYLIST_JOB) {
        await handleYoutubePlaylist(job as Job<MusicYoutubePlaylistJob>);
        return;
      }
      // Spec 162, NFR-4
      if (job.name === MUSIC_DISC_VIDEO_JOB) {
        await handleMusicDiscVideo(job as Job<MusicDiscVideoJob>);
        return;
      }
      if (job.name !== MUSIC_TRACK_JOB) {
        console.log(`[music] unknown job ${job.name}, ignoring`);
        return;
      }
      await handleMusicTrack(job as Job<MusicTrackJob>);
    },
    { connection, concurrency: 1 },
  );
  worker.on('failed', (job, err) => {
    console.error(`[music] job ${job?.id} failed:`, err.message);
  });
  console.log(
    `[music] Worker started on queue ${MUSIC_QUEUE}, concurrency 1, ${YOUTUBE_REQUEST_GAP_MS} ms between YouTube requests`,
  );

  const cancelSubscriber = new Redis(connection);
  await cancelSubscriber.subscribe(MUSIC_CANCEL_CHANNEL);
  cancelSubscriber.on('message', (_channel, message) => {
    let parsed: MusicCancelMessage;
    try {
      parsed = JSON.parse(message) as MusicCancelMessage;
    } catch (err) {
      console.error(`[music] malformed cancellation message, discarding: ${message}`, err);
      return;
    }
    const target = parseCancelTarget(parsed);
    if (target === null) {
      console.error(`[music] cancellation message must carry exactly one id, ignoring: ${message}`);
      return;
    }
    if (cancelDownload(target.kind, target.id)) {
      console.log(`[music] cancellation applied to ${target.kind} download ${target.id}`);
    } else {
      console.log(`[music] cancellation received for ${target.kind} ${target.id}, not running here`);
    }
  });
  console.log(`[music] listening on channel ${MUSIC_CANCEL_CHANNEL}`);

  const shutdown = (signal: NodeJS.Signals) => {
    console.log(`[music] ${signal} received, closing`);
    void (async () => {
      const cancelled = cancelAllDownloads();
      if (cancelled > 0) console.log(`[music] cancelled ${cancelled} running download(s), api requeues them at the next boot`);
      await worker.close().catch((err) => console.error('[music] worker close failed:', err));
      await cancelSubscriber.quit().catch(() => cancelSubscriber.disconnect());
      clearInterval(leaseRenewal);
      await releaseMusicLease(leaseClient, leaseId).catch(() => false);
      await leaseClient.quit().catch(() => leaseClient.disconnect());
      process.exit(0);
    })();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

main().catch((error) => {
  console.error('[music] fatal error during bootstrap:', error);
  process.exit(1);
});
