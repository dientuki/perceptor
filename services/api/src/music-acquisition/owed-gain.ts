import { MusicLoudnessOutcome, Prisma } from '@prisma/client';

export type GainTrack = {
  filePath: string | null;
  fileAdopted: boolean;
  loudness: MusicLoudnessOutcome | null;
};

// Spec 178, REQ-6 REQ-7 REQ-8 REQ-12
export function earnsAlbumGain(tracks: GainTrack[]): boolean {
  return (
    tracks.every(
      (track) =>
        track.filePath !== null &&
        !track.fileAdopted &&
        (track.loudness === 'WRITTEN' || track.loudness === 'SILENT'),
    ) && tracks.some((track) => track.loudness === 'WRITTEN')
  );
}

// Spec 178, REQ-6 REQ-9
export async function oweAlbumGain(
  tx: Prisma.TransactionClient,
  albumId: number,
): Promise<boolean> {
  const tracks = await tx.musicTrack.findMany({
    where: { albumId },
    select: { filePath: true, fileAdopted: true, loudness: true },
  });
  if (!earnsAlbumGain(tracks)) return false;
  await tx.musicAlbum.updateMany({
    where: { id: albumId },
    data: { gainOwedAt: new Date() },
  });
  return true;
}
