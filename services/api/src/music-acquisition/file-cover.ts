// Spec 182, REQ-3 REQ-4 REQ-5 NFR-3

export type FileCover = { sha256?: string | null } | null | undefined;

export type FileCoverColumns = {
  coverSha256: string | null;
  coverReadAt: Date | null;
};

export type CoveredTrack = {
  id: number;
  discNumber: number;
  position: number;
  filePath: string | null;
  fileAdopted: boolean;
  coverSha256: string | null;
  coverReadAt: Date | null;
};

const SHA256 = /^[0-9a-f]{64}$/;

export function fileCoverColumns(cover: FileCover): FileCoverColumns {
  const unread = { coverSha256: null, coverReadAt: null };
  if (!cover) return unread;
  const sha256 = cover.sha256 ?? null;
  if (sha256 !== null && !SHA256.test(sha256)) return unread;
  return { coverSha256: sha256, coverReadAt: new Date() };
}

const isRead = (track: CoveredTrack) =>
  track.filePath !== null && track.coverReadAt !== null;

const distinctPictures = (tracks: CoveredTrack[]) =>
  new Set(tracks.map((track) => track.coverSha256)).size;

// Spec 182, REQ-1 REQ-5
export function filedCoversDiffer(tracks: CoveredTrack[]): boolean {
  return (
    distinctPictures(
      tracks.filter((track) => isRead(track) && !track.fileAdopted),
    ) > 1
  );
}

// Spec 182, REQ-4 REQ-5 REQ-6
export function coverMismatch(
  tracks: CoveredTrack[],
): { trackIds: number[]; fixable: boolean } | null {
  const read = tracks
    .filter(isRead)
    .sort((a, b) => a.discNumber - b.discNumber || a.position - b.position);
  if (distinctPictures(read) < 2) return null;

  const filed = read.filter((track) => !track.fileAdopted);
  const voters = filed.length > 0 ? filed : read;
  const votes = new Map<string | null, number>();
  for (const track of voters)
    votes.set(track.coverSha256, (votes.get(track.coverSha256) ?? 0) + 1);
  const most = Math.max(...votes.values());
  const album = voters.find(
    (track) => votes.get(track.coverSha256) === most,
  )!.coverSha256;

  return {
    trackIds: read
      .filter((track) => track.coverSha256 !== album)
      .map((track) => track.id),
    fixable: filedCoversDiffer(tracks),
  };
}
