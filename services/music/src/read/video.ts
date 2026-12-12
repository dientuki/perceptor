import { innertube } from '../match/search';
import { youtubePacer, type Pacer } from '../pacing';
import type { VideoReadResult } from './video-to-report';

type RawChapter = { title?: { text?: string } | string; time_range_start_millis?: number };

type RawMarker = { marker_key?: string; value?: { chapters?: RawChapter[] } };

type RawVideoInfo = {
  basic_info: {
    id?: string;
    title?: string;
    author?: string;
    channel?: { name?: string };
    duration?: number;
    is_live?: boolean;
    is_upcoming?: boolean;
    short_description?: string;
  };
  player_overlays?: { decorated_player_bar?: { player_bar?: { markers_map?: RawMarker[] } } };
};

const OWN_CHAPTER_KEYS = ['DESCRIPTION_CHAPTERS', 'AUTO_CHAPTERS'];

function chapterTitle(chapter: RawChapter): string {
  const raw = chapter.title;
  return (typeof raw === 'string' ? raw : (raw?.text ?? '')).trim();
}

function youtubeChapters(info: RawVideoInfo): VideoReadResult['chapters'] {
  const markers = info.player_overlays?.decorated_player_bar?.player_bar?.markers_map ?? [];
  for (const key of OWN_CHAPTER_KEYS) {
    const marker = markers.find((m) => m.marker_key === key && (m.value?.chapters?.length ?? 0) > 0);
    if (marker) {
      return (marker.value?.chapters ?? [])
        .filter((chapter) => typeof chapter.time_range_start_millis === 'number')
        .map((chapter) => ({ title: chapterTitle(chapter), startMs: chapter.time_range_start_millis as number }));
    }
  }
  return [];
}

// Spec 162, REQ-2 REQ-3
export async function readYoutubeVideo(
  videoId: string,
  pacer: Pacer = youtubePacer,
  signal?: AbortSignal,
): Promise<VideoReadResult> {
  const yt = await innertube();
  const info = (await pacer.run(() => yt.getInfo(videoId), signal)) as unknown as RawVideoInfo;
  const basic = info.basic_info;
  return {
    youtubeVideoId: videoId,
    title: basic.title ?? '',
    channelName: basic.channel?.name ?? basic.author ?? null,
    durationSeconds: typeof basic.duration === 'number' ? basic.duration : null,
    isLive: basic.is_live === true,
    isUpcoming: basic.is_upcoming === true,
    chapters: youtubeChapters(info),
    description: basic.short_description ?? null,
  };
}
