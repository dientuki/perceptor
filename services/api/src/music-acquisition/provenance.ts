import { formatSourceQuality } from './source-quality';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export type ProvenanceRow = {
  kind: string;
  videoId: string | null;
  sourcePath: string | null;
  releaseTitle?: string | null;
  cueTrackNumber?: number | null;
  conversion: string | null;
  convertedAt: Date | null;
  downloadedAt: Date | null;
  sourceCodec: string | null;
  sourceBitrateKbps: number | null;
  sourceBitrateMode: string | null;
  sourceBitDepth: number | null;
  sourceSampleRateHz: number | null;
};

export type MusicProvenance = {
  provenanceProvider: string | null;
  provenanceSource: string | null;
  provenanceEncodedAt: Date | null;
  provenanceSourceQuality: string | null;
};

// Spec 136, REQ-1 REQ-1a REQ-2 REQ-6 NFR-4
export function musicProvenance(row: ProvenanceRow): MusicProvenance {
  const youtube = row.kind === 'YOUTUBE_MUSIC';
  const torrent = row.kind.startsWith('TORRENT_');
  // Spec 147, REQ-5
  const upload = row.kind === 'LOCAL_FOLDER';

  let source: string | null = null;
  if (youtube) {
    source =
      row.videoId !== null && VIDEO_ID.test(row.videoId)
        ? `https://www.youtube.com/watch?v=${row.videoId}`
        : null;
  } else if (torrent || upload) {
    const path = row.sourcePath;
    const title = upload ? '' : (row.releaseTitle?.trim() ?? '');
    // Spec 136, Amendments 0.2.0
    source =
      path !== null && path !== '' && !path.startsWith('/')
        ? title === ''
          ? path
          : `${title}/${path}`
        : null;
    // Spec 141, REQ-7
    if (source !== null && row.cueTrackNumber != null) {
      source += ` [track ${String(row.cueTrackNumber).padStart(2, '0')}]`;
    }
  }

  return {
    provenanceProvider: youtube
      ? 'youtube'
      : torrent
        ? 'torrent'
        : upload
          ? 'upload'
          : null,
    provenanceSource: source,
    provenanceEncodedAt:
      row.conversion === 'CONVERTED' ? row.convertedAt : row.downloadedAt,
    provenanceSourceQuality: formatSourceQuality({
      codec: row.sourceCodec,
      bitrateKbps: row.sourceBitrateKbps,
      bitrateMode: row.sourceBitrateMode,
      bitDepth: row.sourceBitDepth,
      sampleRateHz: row.sourceSampleRateHz,
    }),
  };
}
