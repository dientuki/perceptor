import { mapEdition, mapReleaseDetail } from './mappers';
import { MbRawMedium, MbRawRelease, MbRawTrack } from './types';
import { pickEdition } from '@/music/edition';

function tracks(count: number, prefix: string): MbRawTrack[] {
  return Array.from({ length: count }, (_, i) => ({
    position: i + 1,
    title: `${prefix} ${i + 1}`,
    length: 200000,
    recording: { id: `${prefix}-rec-${i + 1}` },
  })) as MbRawTrack[];
}

function medium(position: number, format: string, count: number, prefix: string): MbRawMedium {
  return { position, format, 'track-count': count, tracks: tracks(count, prefix) };
}

const CD_PLUS_DVD: MbRawRelease = {
  id: '0b516e82-f10a-456f-86d1-42ae0bde0b37',
  title: 'Follow the Cipher',
  status: 'Official',
  date: '2018-05-11',
  media: [medium(1, 'CD', 11, 'cd'), medium(2, 'DVD-Video', 16, 'video')],
};

const CD_ONLY: MbRawRelease = {
  id: '75838a0c-eb6d-456a-9d09-cb60139fcbaf',
  title: 'Follow the Cipher',
  status: 'Official',
  date: '2018-05-11',
  media: [medium(1, 'CD', 11, 'cd')],
};

const DVD_AUDIO: MbRawRelease = {
  id: '11111111-0000-0000-0000-000000000000',
  title: 'Surround Mix',
  status: 'Official',
  date: '2004-01-01',
  media: [medium(1, 'CD', 10, 'cd'), medium(2, 'DVD-Audio', 10, 'dvda')],
};

// This suite exists because a release's video media (the DVD-Video of a
// CD+DVD edition: music videos, vlogs, interviews) used to count toward the
// edition's track count and turn into MusicTrack rows that YouTube
// acquisition then tried to download, with no error anywhere (Spec 125, REQ-8
// AC-8). Edition selection and the tracklist must ignore video media, while
// audio formats that merely sound like video (DVD-Audio) must still count.

describe('video media are ignored by editions', () => {
  it('does not count a DVD-Video medium toward the track count', () => {
    expect(mapEdition(CD_PLUS_DVD).trackCount).toBe(11);
  });

  it('lists no track from a DVD-Video medium', () => {
    const detail = mapReleaseDetail(CD_PLUS_DVD);
    expect(detail.tracks).toHaveLength(11);
    expect(detail.tracks.every((t) => t.discNumber === 1)).toBe(true);
  });

  it('keeps listing every medium in the informational format label', () => {
    expect(mapEdition(CD_PLUS_DVD).format).toBe('CD + DVD-Video');
  });

  it('counts a CD-only release as before', () => {
    expect(mapEdition(CD_ONLY).trackCount).toBe(11);
    expect(mapReleaseDetail(CD_ONLY).tracks).toHaveLength(11);
  });

  it('still counts a DVD-Audio medium and keeps its disc position', () => {
    expect(mapEdition(DVD_AUDIO).trackCount).toBe(20);
    const detail = mapReleaseDetail(DVD_AUDIO);
    expect(detail.tracks).toHaveLength(20);
    expect(detail.tracks.some((t) => t.discNumber === 2)).toBe(true);
  });

  it('keeps the MusicBrainz position of an audio medium after a video one', () => {
    const release: MbRawRelease = {
      ...CD_ONLY,
      media: [medium(1, 'DVD', 5, 'v'), medium(2, 'CD', 3, 'cd')],
    };
    expect(mapReleaseDetail(release).tracks.map((t) => t.discNumber)).toEqual([2, 2, 2]);
  });

  it('treats any format containing Video as video', () => {
    const release: MbRawRelease = { ...CD_ONLY, media: [medium(1, 'Enhanced Video CD', 4, 'v')] };
    expect(mapEdition(release).trackCount).toBe(0);
    expect(mapReleaseDetail(release).tracks).toHaveLength(0);
  });

  it('picks an edition whose listed tracks are all audio', () => {
    const picked = pickEdition([CD_PLUS_DVD, CD_ONLY].map(mapEdition));
    const raw = [CD_PLUS_DVD, CD_ONLY].find((r) => r.id === picked?.mbid)!;
    expect(picked?.trackCount).toBe(11);
    expect(mapReleaseDetail(raw).tracks).toHaveLength(11);
  });
});
