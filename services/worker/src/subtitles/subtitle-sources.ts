import { normalizeIso3 } from '../ffmpeg/iso639';
import { subtitleGroupOf } from '../ffmpeg/params';

export interface SubtitleSource {
  ordinal: number;
  codec: string;
  languageIso3: string | null;
  title: string | null;
  forced: boolean;
}

// Spec 105, REQ-17
export function embeddedSubtitleSources(streams: any[]): SubtitleSource[] {
  return streams
    .filter((s) => s?.codec_type === 'subtitle')
    .map((s, ordinal) => {
      const lang = normalizeIso3(s.tags?.language || '');
      return {
        ordinal,
        codec: s.codec_name || '',
        languageIso3: !lang || lang === 'und' ? null : lang,
        title: s.tags?.title ?? null,
        forced: s.disposition?.forced === 1,
      };
    });
}

// Spec 105, REQ-11
export function resolveTextSource(
  streams: any[],
  ordinal: number,
  expectedIso3: string,
): SubtitleSource | null {
  const source = embeddedSubtitleSources(streams)[ordinal];
  if (!source || source.forced) return null;
  if (subtitleGroupOf({ codec_name: source.codec }) !== 'text') return null;
  if (source.languageIso3 !== normalizeIso3(expectedIso3)) return null;
  return source;
}
