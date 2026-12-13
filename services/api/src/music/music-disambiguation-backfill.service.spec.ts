import {
  MusicDisambiguationBackfillService,
  MAX_CONSECUTIVE_FAILURES,
} from './music-disambiguation-backfill.service';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { musicBrainzError } from '@/clients/musicbrainz/errors';
import { MbReleaseDetail } from '@/clients/musicbrainz/types';

interface AlbumRow {
  id: number;
  title: string;
  editionMbid: string;
  tracksSyncedAt: Date | null;
  disambiguationBackfilledAt: Date | null;
}

interface TrackRow {
  albumId: number;
  discNumber: number;
  position: number;
  recordingDisambiguation: string | null;
}

const LIVE = 'live, 1995-01-31: Ronnie Scott’s Jazz Club, London, England, UK';

class FakePrisma {
  albums: AlbumRow[] = [];
  tracks: TrackRow[] = [];

  musicAlbum = {
    findMany: jest.fn(async () =>
      this.albums
        .filter(
          (a) =>
            a.disambiguationBackfilledAt === null && a.tracksSyncedAt !== null,
        )
        .sort((a, b) => a.id - b.id)
        .map((a) => ({ ...a })),
    ),
    updateMany: jest.fn(
      async ({
        where,
        data,
      }: {
        where: { id: number; disambiguationBackfilledAt: null };
        data: { disambiguationBackfilledAt: Date };
      }) => {
        const hit = this.albums.filter(
          (a) => a.id === where.id && a.disambiguationBackfilledAt === null,
        );
        hit.forEach(
          (a) =>
            (a.disambiguationBackfilledAt = data.disambiguationBackfilledAt),
        );
        return { count: hit.length };
      },
    ),
  };

  musicTrack = {
    updateMany: jest.fn(
      async ({
        where,
        data,
      }: {
        where: Omit<TrackRow, 'recordingDisambiguation'>;
        data: Pick<TrackRow, 'recordingDisambiguation'>;
      }) => {
        const hit = this.tracks.filter(
          (t) =>
            t.albumId === where.albumId &&
            t.discNumber === where.discNumber &&
            t.position === where.position,
        );
        hit.forEach((t) => Object.assign(t, data));
        return { count: hit.length };
      },
    ),
  };
}

function album(id: number, stamped = false): AlbumRow {
  return {
    id,
    title: `Album ${id}`,
    editionMbid: `eeeeeeee-0000-0000-0000-00000000000${id}`,
    tracksSyncedAt: new Date('2026-11-01'),
    disambiguationBackfilledAt: stamped ? new Date('2026-11-02') : null,
  };
}

function release(mbid: string): MbReleaseDetail {
  const track = (
    discNumber: number,
    position: number,
    recordingDisambiguation: string | null,
  ) => ({
    recordingMbid: `r${discNumber}-${position}`,
    discNumber,
    position,
    title: 'x',
    durationMs: 1000,
    artistCredit: null,
    artistMbids: [],
    recordingDisambiguation,
    artists: [],
  });
  return {
    mbid,
    title: 'x',
    releaseGroupMbid: null,
    barcode: null,
    tracks: [track(1, 1, null), track(2, 1, LIVE)],
  };
}

// This suite exists because the boot backfill fails with nothing to notice: a
// pass that stamps an album whose lookup failed (a 503, MusicBrainz
// unreachable at boot) never reads it again, so its live recordings keep
// reading no_match forever; a pass that writes by position alone puts a
// disc-2 disambiguation on disc 1; and a pass that re-reads stamped albums
// spends one gated MusicBrainz request per album on every restart
// (Spec 139, NFR-3 AC-4 AC-10).
describe('MusicDisambiguationBackfillService', () => {
  let prisma: FakePrisma;
  let musicBrainz: { release: jest.Mock };
  let service: MusicDisambiguationBackfillService;

  beforeEach(() => {
    prisma = new FakePrisma();
    musicBrainz = { release: jest.fn(async (mbid: string) => release(mbid)) };
    service = new MusicDisambiguationBackfillService(
      prisma as unknown as PrismaService,
      musicBrainz as unknown as MusicBrainzClient,
    );
  });

  function track(albumId: number, discNumber: number, position = 1): TrackRow {
    const row = {
      albumId,
      discNumber,
      position,
      recordingDisambiguation: null,
    };
    prisma.tracks.push(row);
    return row;
  }

  it('fills each track by disc and position and stamps the album', async () => {
    prisma.albums.push(album(1));
    const studio = track(1, 1);
    const live = track(1, 2);

    expect(await service.backfill()).toBe(1);

    expect(musicBrainz.release).toHaveBeenCalledWith(
      prisma.albums[0].editionMbid,
    );
    expect(studio.recordingDisambiguation).toBeNull();
    expect(live.recordingDisambiguation).toBe(LIVE);
    expect(prisma.albums[0].disambiguationBackfilledAt).not.toBeNull();
  });

  it('skips an album already stamped and makes no request for it', async () => {
    prisma.albums.push(album(1, true));
    const held = track(1, 2);

    expect(await service.backfill()).toBe(0);

    expect(musicBrainz.release).not.toHaveBeenCalled();
    expect(held.recordingDisambiguation).toBeNull();
  });

  it('skips an album whose tracklist was never synced', async () => {
    prisma.albums.push({ ...album(1), tracksSyncedAt: null });

    expect(await service.backfill()).toBe(0);

    expect(musicBrainz.release).not.toHaveBeenCalled();
  });

  it('does not repeat itself on a second boot', async () => {
    prisma.albums.push(album(1));
    track(1, 2);
    await service.backfill();
    musicBrainz.release.mockClear();

    expect(await service.backfill()).toBe(0);

    expect(musicBrainz.release).not.toHaveBeenCalled();
  });

  it('leaves an album whose lookup failed unstamped and unwritten, and goes on with the next', async () => {
    prisma.albums.push(album(1), album(2));
    const failed = track(1, 2);
    const next = track(2, 2);
    musicBrainz.release.mockImplementation(async (mbid: string) => {
      if (mbid === prisma.albums[0].editionMbid) throw musicBrainzError(503);
      return release(mbid);
    });

    expect(await service.backfill()).toBe(1);

    expect(prisma.albums[0].disambiguationBackfilledAt).toBeNull();
    expect(failed.recordingDisambiguation).toBeNull();
    expect(prisma.albums[1].disambiguationBackfilledAt).not.toBeNull();
    expect(next.recordingDisambiguation).toBe(LIVE);
  });

  it('stops after consecutive failures, leaving the rest for the next boot', async () => {
    for (let id = 1; id <= MAX_CONSECUTIVE_FAILURES + 2; id++)
      prisma.albums.push(album(id));
    musicBrainz.release.mockRejectedValue(musicBrainzError(0));

    expect(await service.backfill()).toBe(0);

    expect(musicBrainz.release).toHaveBeenCalledTimes(MAX_CONSECUTIVE_FAILURES);
    expect(
      prisma.albums.every((a) => a.disambiguationBackfilledAt === null),
    ).toBe(true);
  });
});
