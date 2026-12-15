import { execFile } from 'node:child_process';
import { YTDLP_PATH } from '../download/run-ytdlp';
import { youtubePacer, type Pacer } from '../pacing';
import type { ReadItem } from './to-report';

export type FlatEntry = { id: string; title: string };

export type ListFlat = (reference: string, signal?: AbortSignal) => Promise<FlatEntry[]>;

const FLAT_TIMEOUT_MS = 60_000;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function key(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase();
}

// Spec 161, REQ-3
export function listFlatWithYtDlp(reference: string, signal?: AbortSignal): Promise<FlatEntry[]> {
  return new Promise((resolve, reject) => {
    execFile(
      YTDLP_PATH,
      ['--flat-playlist', '--no-warnings', '--print', '%(id)s\t%(title)s', `https://www.youtube.com/playlist?list=${reference}`],
      { timeout: FLAT_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, signal },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        const entries: FlatEntry[] = [];
        for (const line of stdout.split('\n')) {
          const [id, ...rest] = line.replace(/\r$/, '').split('\t');
          if (id && VIDEO_ID.test(id)) entries.push({ id, title: rest.join('\t') });
        }
        resolve(entries);
      },
    );
  });
}

// Spec 161, REQ-3
export function mergeMissingIds(items: ReadItem[], flat: FlatEntry[]): ReadItem[] {
  const taken = new Set(items.flatMap((item) => (item.videoId ? [item.videoId] : [])));
  const free = flat.filter((entry) => !taken.has(entry.id));
  return items.map((item) => {
    if (item.videoId) return item;
    const wanted = key(item.title);
    const matches = free.filter((entry) => key(entry.title) === wanted);
    if (matches.length !== 1) return item;
    return { ...item, videoId: matches[0].id };
  });
}

// Spec 161, REQ-3
export async function fillMissingIds(
  reference: string,
  items: ReadItem[],
  pacer: Pacer = youtubePacer,
  signal?: AbortSignal,
  listFlat: ListFlat = listFlatWithYtDlp,
): Promise<ReadItem[]> {
  if (items.every((item) => item.videoId)) return items;
  try {
    const flat = await pacer.run(() => listFlat(reference, signal), signal);
    return mergeMissingIds(items, flat);
  } catch (error) {
    if (signal?.aborted) throw error;
    console.warn(`[music] youtube playlist ${reference}: could not fill missing ids: ${error instanceof Error ? error.message : String(error)}`);
    return items;
  }
}
