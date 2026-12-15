import { extname, normalize, relative, sep } from 'node:path';
import { CueTrack } from './torrent-match';

// Spec 131, REQ-8; Spec 165, REQ-5
export function readyRowData(input: {
  downloadPath: string;
  storedPath: string;
  relativePath: string;
  codec: string | null;
  durationMs: number | null;
  cue?: CueTrack;
}) {
  return {
    status: 'READY' as const,
    progress: 1,
    relativePath: input.storedPath,
    audioContainer:
      extname(input.relativePath).slice(1).toLowerCase().slice(0, 16) || null,
    audioCodec: input.codec ? input.codec.slice(0, 64) : null,
    durationMs: input.durationMs,
    // Spec 141, REQ-3 NFR-2
    ...(input.cue
      ? {
          cueTrackNumber: input.cue.number,
          cueStartFrame: input.cue.startFrame,
          cueEndFrame: input.cue.endFrame ?? null,
        }
      : {}),
    // Spec 136, REQ-1a REQ-2
    sourcePath: relative(normalize(input.downloadPath), input.storedPath)
      .split(sep)
      .join('/'),
    downloadedAt: new Date(),
    errorKey: null,
    retryable: false,
  };
}
