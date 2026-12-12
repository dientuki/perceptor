import { UnrecoverableError, type Job } from 'bullmq';
import * as musicReports from '../api/music-reports';
import type { YoutubePlaylistReadDetails, YoutubePlaylistReadInput, YoutubeVideoReadInput } from '../api/music-reports';
import { youtubePacer, type Pacer } from '../pacing';
import type { MusicYoutubePlaylistJob } from '../queue/types';
import { classifyReadFailure, classifyVideoReadFailure } from '../read/classify-read-failure';
import { readYoutubePlaylist } from '../read/playlist';
import { toReport, type PlaylistReadResult } from '../read/to-report';
import { readYoutubeVideo } from '../read/video';
import { toVideoReport, type VideoReadResult } from '../read/video-to-report';
import { isDownloadGone } from './music-track.job';

export type YoutubePlaylistReports = {
  details(id: number): Promise<YoutubePlaylistReadDetails>;
  read(id: number, playlist: YoutubePlaylistReadInput): Promise<boolean>;
  videoRead(id: number, video: YoutubeVideoReadInput): Promise<boolean>;
  failed(id: number, errorKey: string, retryable: boolean): Promise<boolean>;
};

export type YoutubePlaylistDeps = {
  reports: YoutubePlaylistReports;
  read(reference: string, maxEntries: number): Promise<PlaylistReadResult>;
  readVideo(videoId: string): Promise<VideoReadResult>;
  pacer: Pacer;
};

export type YoutubePlaylistOutcome = 'read' | 'failed' | 'gone';

export function defaultYoutubePlaylistDeps(): YoutubePlaylistDeps {
  return {
    reports: {
      details: musicReports.youtubePlaylistReadDetails,
      read: musicReports.youtubePlaylistRead,
      videoRead: musicReports.youtubeVideoRead,
      failed: musicReports.youtubePlaylistReadFailed,
    },
    read: (reference, maxEntries) => readYoutubePlaylist(reference, maxEntries, youtubePacer),
    readVideo: (videoId) => readYoutubeVideo(videoId, youtubePacer),
    pacer: youtubePacer,
  };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Spec 161, REQ-3 REQ-14 REQ-15
export async function runYoutubePlaylist(id: number, deps: YoutubePlaylistDeps): Promise<YoutubePlaylistOutcome> {
  try {
    const details = await deps.reports.details(id);
    // Spec 162, REQ-2 REQ-3
    if (details.kind === 'DISC_VIDEO') {
      let video: VideoReadResult;
      try {
        video = await deps.readVideo(details.youtubeReference);
      } catch (error) {
        const failure = classifyVideoReadFailure(error);
        console.error(`[music] youtube playlist read ${id}: DISC_VIDEO read failed (${failure.errorKey}): ${describe(error)}`);
        await deps.reports.failed(id, failure.errorKey, failure.retryable);
        return 'failed';
      }
      const videoReport = toVideoReport(video);
      console.log(
        `[music] youtube playlist read ${id}: DISC_VIDEO, ${videoReport.chapters.length} chapters${videoReport.isLive ? ' (live)' : ''}`,
      );
      await deps.reports.videoRead(id, videoReport);
      return 'read';
    }
    let result: PlaylistReadResult;
    try {
      result = await deps.read(details.youtubeReference, details.maxEntries);
    } catch (error) {
      const failure = classifyReadFailure(error);
      console.error(`[music] youtube playlist read ${id}: ${details.kind} read failed (${failure.errorKey}): ${describe(error)}`);
      await deps.reports.failed(id, failure.errorKey, failure.retryable);
      return 'failed';
    }
    const report = toReport(result, details.maxEntries);
    console.log(
      `[music] youtube playlist read ${id}: ${details.kind}, ${report.entries.length} entries${report.truncated ? ' (truncated)' : ''}`,
    );
    await deps.reports.read(id, report);
    return 'read';
  } catch (error) {
    if (isDownloadGone(error)) return 'gone';
    throw error;
  }
}

// Spec 161, REQ-3 NFR-4
export async function handleYoutubePlaylist(
  job: Job<MusicYoutubePlaylistJob>,
  deps: YoutubePlaylistDeps = defaultYoutubePlaylistDeps(),
): Promise<YoutubePlaylistOutcome> {
  const id = job.data?.youtubePlaylistReadId;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    throw new UnrecoverableError(`music-youtube-playlist job ${job.id} carries no youtubePlaylistReadId`);
  }
  try {
    const outcome = await runYoutubePlaylist(id, deps);
    console.log(`[music] youtube playlist read ${id}: ${outcome}`);
    return outcome;
  } catch (error) {
    console.error(`[music] youtube playlist read ${id} failed:`, error);
    if (error instanceof UnrecoverableError) throw error;
    throw new UnrecoverableError(describe(error));
  } finally {
    await deps.pacer.wait();
  }
}
