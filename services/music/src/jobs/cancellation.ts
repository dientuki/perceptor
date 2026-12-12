import type { MusicCancelMessage } from '../queue/types';

export type DownloadKind = 'track' | 'disc-video';

const running = new Map<string, AbortController>();

function key(kind: DownloadKind, id: number): string {
  return `${kind}:${id}`;
}

// Spec 126, REQ-8; Spec 162, NFR-4
export function registerDownload(kind: DownloadKind, id: number): AbortSignal {
  const controller = new AbortController();
  running.set(key(kind, id), controller);
  return controller.signal;
}

export function cancelDownload(kind: DownloadKind, id: number): boolean {
  const controller = running.get(key(kind, id));
  if (!controller) return false;
  controller.abort();
  return true;
}

export function releaseDownload(kind: DownloadKind, id: number, signal: AbortSignal): void {
  if (running.get(key(kind, id))?.signal === signal) running.delete(key(kind, id));
}

export const registerTrackDownload = (id: number) => registerDownload('track', id);
export const cancelTrackDownload = (id: number) => cancelDownload('track', id);
export const releaseTrackDownload = (id: number, signal: AbortSignal) => releaseDownload('track', id, signal);

// Spec 126, NFR-3
export function cancelAllDownloads(): number {
  for (const controller of running.values()) controller.abort();
  return running.size;
}

// Spec 162, NFR-4
export function parseCancelTarget(message: MusicCancelMessage): { kind: DownloadKind; id: number } | null {
  const track = message?.trackDownloadId;
  const disc = message?.discVideoDownloadId;
  const hasTrack = typeof track === 'number' && Number.isInteger(track);
  const hasDisc = typeof disc === 'number' && Number.isInteger(disc);
  if (hasTrack === hasDisc) return null;
  return hasTrack ? { kind: 'track', id: track } : { kind: 'disc-video', id: disc as number };
}
