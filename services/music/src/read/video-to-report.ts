import type { YoutubeVideoReadInput } from '../api/music-reports';

export const MAX_DESCRIPTION_LENGTH = 20000;

export type VideoReadResult = {
  youtubeVideoId: string;
  title: string;
  channelName: string | null;
  durationSeconds: number | null;
  isLive: boolean;
  isUpcoming: boolean;
  chapters: { title: string; startMs: number }[];
  description: string | null;
};

// Spec 162, REQ-2 REQ-3
export function toVideoReport(result: VideoReadResult): YoutubeVideoReadInput {
  const duration = result.durationSeconds;
  const durationMs = duration !== null && Number.isFinite(duration) && duration > 0 ? Math.round(duration * 1000) : 0;
  const chapters = result.chapters
    .filter((chapter) => Number.isFinite(chapter.startMs) && chapter.startMs >= 0)
    .map((chapter) => ({ title: chapter.title.trim(), startMs: Math.round(chapter.startMs) }))
    .sort((a, b) => a.startMs - b.startMs);
  const channel = result.channelName?.trim() ?? '';
  return {
    youtubeVideoId: result.youtubeVideoId,
    title: result.title,
    channelName: channel.length > 0 ? channel : null,
    durationMs,
    isLive: result.isLive || result.isUpcoming,
    chapters,
    description: (result.description ?? '').slice(0, MAX_DESCRIPTION_LENGTH),
  };
}
