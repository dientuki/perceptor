const running = new Map<number, AbortController>();

// Spec 126, REQ-8
export function registerTrackDownload(trackDownloadId: number): AbortSignal {
  const controller = new AbortController();
  running.set(trackDownloadId, controller);
  return controller.signal;
}

export function cancelTrackDownload(trackDownloadId: number): boolean {
  const controller = running.get(trackDownloadId);
  if (!controller) return false;
  controller.abort();
  return true;
}

export function releaseTrackDownload(trackDownloadId: number, signal: AbortSignal): void {
  if (running.get(trackDownloadId)?.signal === signal) running.delete(trackDownloadId);
}

// Spec 126, NFR-3
export function cancelAllTrackDownloads(): number {
  for (const controller of running.values()) controller.abort();
  return running.size;
}
