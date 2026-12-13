import {
  MusicMetadataBackfillService,
  MAX_CONSECUTIVE_FAILURES,
} from './music-metadata-backfill.service';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { MusicCatalogLinkService } from './music-catalog-link.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import { ArtistImagesService } from './artist-images.service';
import { MusicRegistrationService } from './music-registration.service';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { musicBrainzError } from '@/clients/musicbrainz/errors';
import {
  MbArtist,
  MbGenre,
  MbReleaseDetail,
  MbReleaseGroup,
} from '@/clients/musicbrainz/types';
import { TrackArtistLinksService } from './track-artist-links.service';

interface AlbumRow {
  id: number;
  mbid: string;
  title: string;
  editionMbid: string;
  artistId: number;
  tracksSyncedAt: Date | null;
  metadataBackfilledAt: Date | null;
}

interface TrackRow {
  albumId: number;
  discNumber: number;
  position: number;
  artistCredit: string | null;
  artistMbids: string[];
}

interface Link {
  ownerId: number;
  genreId: number;
  votes: number;
}

const ARTISTS: Record<number, string> = {
  1: '11111111-1111-1111-1111-111111111111',
  2: '22222222-2222-2222-2222-222222222222',
};

class FakePrisma {
  albums: AlbumRow[] = [];
  tracks: TrackRow[] = [];
  genres: { id: number; name: string }[] = [];
  albumGenres: Link[] = [];
  artistGenres: Link[] = [];

  musicAlbum = {
    findMany: jest.fn(async () =>
      this.albums
        .filter(
          (a) => a.metadataBackfilledAt === null && a.tracksSyncedAt !== null,
        )
        .sort((a, b) => a.id - b.id)
        .map((a) => ({ ...a, artist: { mbid: ARTISTS[a.artistId] } })),
    ),
    updateMany: jest.fn(
      async ({
        where,
        data,
      }: {
        where: { id: number; metadataBackfilledAt: null };
        data: { metadataBackfilledAt: Date };
      }) => {
        const hit = this.albums.filter(
          (a) => a.id === where.id && a.metadataBackfilledAt === null,
        );
        hit.forEach(
          (a) => (a.metadataBackfilledAt = data.metadataBackfilledAt),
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
        where: Omit<TrackRow, 'artistCredit' | 'artistMbids'>;
        data: Pick<TrackRow, 'artistCredit' | 'artistMbids'>;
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

  musicGenre = {
    createMany: jest.fn(async ({ data }: { data: { name: string }[] }) => {
      for (const { name } of data) {
        if (!this.genres.some((g) => g.name === name))
          this.genres.push({ id: this.genres.length + 1, name });
      }
    }),
    findMany: jest.fn(
      async ({ where }: { where: { name: { in: string[] } } }) =>
        this.genres.filter((g) => where.name.in.includes(g.name)),
    ),
  };

  // Spec 144, REQ-3
  musicAlbumGenreOverride = {
    create: jest.fn(),
    createMany: jest.fn(),
    update: jest.fn(),
    upsert: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
  };

  musicAlbumGenre = {
    upsert: jest.fn(async (args: UpsertArgs<'albumId'>) =>
      upsertLink(
        this.albumGenres,
        args.create.albumId,
        args.create.genreId,
        args.update.votes,
      ),
    ),
  };

  musicArtistGenre = {
    upsert: jest.fn(async (args: UpsertArgs<'artistId'>) =>
      upsertLink(
        this.artistGenres,
        args.create.artistId,
        args.create.genreId,
        args.update.votes,
      ),
    ),
    count: jest.fn(
      async ({
        where,
      }: {
        where: { artistId: number; votes: { gt: number } };
      }) =>
        this.artistGenres.filter(
          (l) => l.ownerId === where.artistId && l.votes > where.votes.gt,
        ).length,
    ),
  };
}

type UpsertArgs<K extends string> = {
  create: Record<K, number> & { genreId: number; votes: number };
  update: { votes: number };
};

function upsertLink(
  links: Link[],
  ownerId: number,
  genreId: number,
  votes: number,
): void {
  const found = links.find(
    (l) => l.ownerId === ownerId && l.genreId === genreId,
  );
  if (found) found.votes = votes;
  else links.push({ ownerId, genreId, votes });
}

function album(id: number, artistId: number, stamped = false): AlbumRow {
  return {
    id,
    mbid: `aaaaaaaa-0000-0000-0000-00000000000${id}`,
    title: `Album ${id}`,
    editionMbid: `eeeeeeee-0000-0000-0000-00000000000${id}`,
    artistId,
    tracksSyncedAt: new Date('2026-11-01'),
    metadataBackfilledAt: stamped ? new Date('2026-11-02') : null,
  };
}

function release(mbid: string): MbReleaseDetail {
  return {
    mbid,
    title: 'x',
    releaseGroupMbid: null,
    barcode: null,
    tracks: [
      {
        recordingMbid: 'r1',
        discNumber: 1,
        position: 1,
        title: 'One',
        durationMs: 1000,
        artistCredit: 'Cher feat. Christina Aguilera',
        artistMbids: ['a1', 'a2'],
        recordingDisambiguation: null,
        artists: [],
      },
    ],
  };
}

function group(
  mbid: string,
  genres: MbGenre[] = [{ name: 'rock', votes: 7 }],
): MbReleaseGroup {
  return {
    mbid,
    title: 'x',
    primaryType: 'Album',
    secondaryTypes: [],
    firstReleaseDate: '2004',
    year: 2004,
    artistMbid: null,
    artistName: 'x',
    genres,
  };
}

function artist(mbid: string): MbArtist {
  return {
    mbid,
    name: 'x',
    sortName: 'x',
    disambiguation: null,
    artistType: null,
    country: null,
    genres: [{ name: 'metal', votes: 4 }],
  };
}

// This suite exists because the boot backfill fails with nothing to notice: a
// pass that re-reads stamped albums spends one MusicBrainz request per album on
// every restart, through the gate interactive searches share; a pass that
// stamps an album whose lookup failed (a 503, a network error) never fills it,
// so its files are tagged with the album artist and genres ordered by name
// forever; and a pass that re-reads an artist whose genres already carry
// votes, or re-reads one artist per album, multiplies the requests for a
// discography of hundreds of albums (Spec 128, NFR-6 AC-16).
describe('MusicMetadataBackfillService', () => {
  let prisma: FakePrisma;
  let musicBrainz: {
    release: jest.Mock;
    releaseGroup: jest.Mock;
    artist: jest.Mock;
  };
  let service: MusicMetadataBackfillService;

  beforeEach(() => {
    prisma = new FakePrisma();
    musicBrainz = {
      release: jest.fn(async (mbid: string) => release(mbid)),
      releaseGroup: jest.fn(async (mbid: string) => group(mbid)),
      artist: jest.fn(async (mbid: string) => artist(mbid)),
    };
    const registration = new MusicRegistrationService(
      prisma as unknown as PrismaService,
      {} as RedisService,
      musicBrainz as unknown as MusicBrainzClient,
      { lookup: jest.fn() } as unknown as ArtistImagesService,
      {} as CatalogSourcesService,
      {} as MusicEnrichmentService,
      {} as MusicCatalogLinkService,
      { link: jest.fn() } as unknown as TrackArtistLinksService,
    );
    service = new MusicMetadataBackfillService(
      prisma as unknown as PrismaService,
      musicBrainz as unknown as MusicBrainzClient,
      registration,
    );
  });

  function track(albumId: number): TrackRow {
    const row = {
      albumId,
      discNumber: 1,
      position: 1,
      artistCredit: null,
      artistMbids: [],
    };
    prisma.tracks.push(row);
    return row;
  }

  it('skips an album already stamped and makes no request for it', async () => {
    prisma.albums.push(album(1, 1, true));
    const held = track(1);

    expect(await service.backfill()).toBe(0);

    expect(musicBrainz.release).not.toHaveBeenCalled();
    expect(musicBrainz.releaseGroup).not.toHaveBeenCalled();
    expect(held.artistCredit).toBeNull();
  });

  it('skips an album whose tracklist was never synced', async () => {
    prisma.albums.push({ ...album(1, 1), tracksSyncedAt: null });

    expect(await service.backfill()).toBe(0);

    expect(musicBrainz.release).not.toHaveBeenCalled();
  });

  it('fills the track credit, the genre votes and stamps the album', async () => {
    prisma.albums.push(album(1, 1));
    const row = track(1);

    expect(await service.backfill()).toBe(1);

    expect(musicBrainz.release).toHaveBeenCalledWith(
      prisma.albums[0].editionMbid,
    );
    expect(musicBrainz.releaseGroup).toHaveBeenCalledWith(
      prisma.albums[0].mbid,
    );
    expect(row).toMatchObject({
      artistCredit: 'Cher feat. Christina Aguilera',
      artistMbids: ['a1', 'a2'],
    });
    expect(prisma.albumGenres).toEqual([{ ownerId: 1, genreId: 1, votes: 7 }]);
    expect(prisma.albums[0].metadataBackfilledAt).not.toBeNull();
  });

  // Spec 144, REQ-3 AC-4
  it('never writes the hand genre list while filling the catalog genres', async () => {
    prisma.albums.push(album(1, 1));
    track(1);

    await service.backfill();

    expect(prisma.albumGenres).not.toEqual([]);
    for (const write of Object.values(prisma.musicAlbumGenreOverride))
      expect(write).not.toHaveBeenCalled();
  });

  it('does not repeat itself on a second boot', async () => {
    prisma.albums.push(album(1, 1));
    track(1);
    await service.backfill();
    musicBrainz.release.mockClear();
    musicBrainz.releaseGroup.mockClear();
    musicBrainz.artist.mockClear();

    expect(await service.backfill()).toBe(0);

    expect(musicBrainz.release).not.toHaveBeenCalled();
    expect(musicBrainz.releaseGroup).not.toHaveBeenCalled();
    expect(musicBrainz.artist).not.toHaveBeenCalled();
  });

  it('leaves an album whose lookup failed unstamped and unwritten, and goes on with the next', async () => {
    prisma.albums.push(album(1, 1), album(2, 1));
    const failed = track(1);
    const next = track(2);
    musicBrainz.releaseGroup.mockImplementation(async (mbid: string) => {
      if (mbid === prisma.albums[0].mbid) throw musicBrainzError(503);
      return group(mbid);
    });

    expect(await service.backfill()).toBe(1);

    expect(prisma.albums[0].metadataBackfilledAt).toBeNull();
    expect(failed.artistCredit).toBeNull();
    expect(prisma.albumGenres.some((l) => l.ownerId === 1)).toBe(false);
    expect(prisma.albums[1].metadataBackfilledAt).not.toBeNull();
    expect(next.artistCredit).toBe('Cher feat. Christina Aguilera');
  });

  it('leaves the album unstamped when only the artist lookup failed', async () => {
    prisma.albums.push(album(1, 1));
    musicBrainz.artist.mockRejectedValue(musicBrainzError(0));

    expect(await service.backfill()).toBe(0);

    expect(prisma.albums[0].metadataBackfilledAt).toBeNull();
  });

  it('stops after consecutive failures, leaving the rest for the next boot', async () => {
    for (let id = 1; id <= MAX_CONSECUTIVE_FAILURES + 2; id++)
      prisma.albums.push(album(id, 1));
    musicBrainz.release.mockRejectedValue(musicBrainzError(503));

    expect(await service.backfill()).toBe(0);

    expect(musicBrainz.release).toHaveBeenCalledTimes(MAX_CONSECUTIVE_FAILURES);
    expect(prisma.albums.every((a) => a.metadataBackfilledAt === null)).toBe(
      true,
    );
  });

  describe('the artist lookup', () => {
    it('is not made when the artist already has a voted genre', async () => {
      prisma.albums.push(album(1, 1));
      prisma.artistGenres.push({ ownerId: 1, genreId: 9, votes: 3 });

      await service.backfill();

      expect(musicBrainz.artist).not.toHaveBeenCalled();
    });

    it('is made when every genre of the artist reads 0, and writes the votes', async () => {
      prisma.albums.push(album(1, 2));
      prisma.genres.push({ id: 1, name: 'Metal' });
      prisma.artistGenres.push({ ownerId: 2, genreId: 1, votes: 0 });

      await service.backfill();

      expect(musicBrainz.artist).toHaveBeenCalledWith(ARTISTS[2]);
      expect(prisma.artistGenres).toEqual([
        { ownerId: 2, genreId: 1, votes: 4 },
      ]);
    });

    it('is made once per artist in a pass, not once per album', async () => {
      prisma.albums.push(album(1, 2), album(2, 2), album(3, 2));
      musicBrainz.artist.mockResolvedValue({
        ...artist(ARTISTS[2]),
        genres: [],
      });

      await service.backfill();

      expect(musicBrainz.artist).toHaveBeenCalledTimes(1);
      expect(prisma.albums.every((a) => a.metadataBackfilledAt !== null)).toBe(
        true,
      );
    });
  });

  it('never rejects out of the bootstrap hook when the database read fails', async () => {
    prisma.musicAlbum.findMany.mockRejectedValue(new Error('db down'));

    expect(() => service.onApplicationBootstrap()).not.toThrow();
    await new Promise((resolve) => setImmediate(resolve));
  });
});
