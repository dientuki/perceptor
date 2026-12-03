import type { MusicProbe, MusicProbeStream } from './decide-conversion';

export interface AudioFacts {
  readable: boolean;
  durationMs: number | null;
  codec: string | null;
  discTag: number | null;
  trackTag: number | null;
  titleTag: string | null;
}

export const UNREADABLE_FACTS: AudioFacts = {
  readable: false,
  durationMs: null,
  codec: null,
  discTag: null,
  trackTag: null,
  titleTag: null,
};

const TRACK_KEYS = ['tracknumber', 'track'];
const DISC_KEYS = ['discnumber', 'disc'];
const TITLE_KEYS = ['title'];

function lowerCaseTags(tags: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!tags || typeof tags !== 'object') {
    return out;
  }
  for (const [key, value] of Object.entries(tags as Record<string, unknown>)) {
    if (typeof value === 'string' || typeof value === 'number') {
      const lower = key.toLowerCase();
      if (!out.has(lower)) {
        out.set(lower, String(value));
      }
    }
  }
  return out;
}

function firstTag(sources: Map<string, string>[], keys: string[]): string | null {
  for (const tags of sources) {
    for (const key of keys) {
      const value = tags.get(key);
      if (value !== undefined && value.trim() !== '') {
        return value;
      }
    }
  }
  return null;
}

// Spec 131, REQ-7
export function parseTagNumber(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const head = value.split('/')[0]?.trim() ?? '';
  if (!/^\d+$/.test(head)) {
    return null;
  }
  const parsed = Number.parseInt(head, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function positiveMs(seconds: unknown): number | null {
  const value = Number(seconds);
  if (seconds === undefined || seconds === null || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const ms = Math.round(value * 1000);
  return ms > 0 && ms <= 2_147_483_647 ? ms : null;
}

// Spec 131, REQ-7 T012
export function audioFacts(metadata: MusicProbe): AudioFacts {
  const audio: MusicProbeStream | undefined = (metadata.streams ?? []).find(
    (s) => s.codec_type === 'audio',
  );
  if (!audio) {
    return { ...UNREADABLE_FACTS };
  }

  const tagSources = [lowerCaseTags(metadata.format?.tags), lowerCaseTags(audio.tags)];
  const codec =
    typeof audio.codec_name === 'string' && audio.codec_name.trim() !== ''
      ? audio.codec_name.trim().toLowerCase()
      : null;
  const title = firstTag(tagSources, TITLE_KEYS)?.trim() ?? null;

  return {
    readable: true,
    durationMs: positiveMs(metadata.format?.duration) ?? positiveMs(audio.duration),
    codec,
    discTag: parseTagNumber(firstTag(tagSources, DISC_KEYS)),
    trackTag: parseTagNumber(firstTag(tagSources, TRACK_KEYS)),
    titleTag: title === '' ? null : title,
  };
}
