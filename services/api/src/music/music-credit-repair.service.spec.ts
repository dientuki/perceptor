import { MusicCatalogSource } from '@prisma/client';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { PrismaService } from '@/prisma/prisma.service';
import {
  CREDIT_REPAIR_DONE_KEY,
  MusicCreditRepairService,
} from './music-credit-repair.service';
import { TrackArtistLinksService } from './track-artist-links.service';

// The repair is the one boot pass that asks MusicBrainz, so a pass that never records it ran
// repeats one request per album at every boot, and one that records it after a failed read
// never repairs those albums. A repaired album with files that is not owed a retag keeps the
// wrong tags forever. None of this raises.

// Spec 154, REQ-17 NFR-1
describe('MusicCreditRepairService', () => {
  const mb = (name: string, mbid: string) => ({
    name,
    mbid,
    source: MusicCatalogSource.MUSICBRAINZ,
    sourceId: mbid,
  });
  let settings: Map<string, string>;
  let tracks: Record<string, unknown>[];
  let owed: number[];
  let release: jest.Mock;
  let service: MusicCreditRepairService;

  beforeEach(() => {
    settings = new Map();
    owed = [];
    tracks = [
      {
        id: 7663,
        albumId: 873,
        discNumber: 1,
        position: 14,
        recordingMbid: 'rec-14',
        artistMbids: ['mb-ama', 'mb-gossow'],
        creditedArtists: [mb('Amaranthe', 'mb-ama')],
        filePath: '/lib/14 Do or Die.opus',
        fileAdopted: false,
      },
    ];
    release = jest.fn(async () => ({
      tracks: [
        {
          discNumber: 1,
          position: 14,
          recordingMbid: 'rec-14',
          artists: [
            mb('Amaranthe', 'mb-ama'),
            mb('Angela Gossow', 'mb-gossow'),
          ],
        },
      ],
    }));
    const tx = {
      musicTrack: {
        updateMany: jest.fn(async ({ where, data }) => {
          Object.assign(
            tracks.find((t) => t.id === where.id)!,
            data,
          );
          return { count: 1 };
        }),
        findMany: jest.fn(async () =>
          tracks.filter((t) => t.filePath).map((t) => ({ albumId: t.albumId })),
        ),
      },
      userMusicAlbum: { findFirst: jest.fn(async () => ({ userId: 'u1' })) },
      musicAlbum: {
        updateMany: jest.fn(async ({ where }) => {
          owed.push(where.id);
          return { count: 1 };
        }),
      },
    };
    const prisma = {
      setting: {
        findUnique: jest.fn(async ({ where }) =>
          settings.has(where.key) ? { value: settings.get(where.key) } : null,
        ),
        upsert: jest.fn(async ({ create }) =>
          settings.set(create.key, create.value),
        ),
      },
      musicTrack: { findMany: jest.fn(async () => tracks) },
      musicAlbum: {
        findMany: jest.fn(async () => [
          { id: 873, editionMbid: 'rel-873', compilation: false },
        ]),
      },
      $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<void>) =>
        fn(tx),
      ),
    };
    service = new MusicCreditRepairService(
      prisma as unknown as PrismaService,
      { release } as unknown as MusicBrainzClient,
      { link: jest.fn() } as unknown as TrackArtistLinksService,
    );
  });

  it('restores both artists, owes the album a retag and records that it ran', async () => {
    await service.run();
    expect(
      (tracks[0].creditedArtists as { name: string }[]).map((a) => a.name),
    ).toEqual(['Amaranthe', 'Angela Gossow']);
    expect(owed).toEqual([873]);
    expect(settings.has(CREDIT_REPAIR_DONE_KEY)).toBe(true);
  });

  it('asks MusicBrainz nothing once it has run', async () => {
    await service.run();
    release.mockClear();
    await service.run();
    expect(release).not.toHaveBeenCalled();
  });

  it('does not record the run when a release cannot be read, so the next boot retries', async () => {
    release.mockRejectedValueOnce(new Error('unavailable'));
    await service.run();
    expect(settings.has(CREDIT_REPAIR_DONE_KEY)).toBe(false);
    expect(owed).toEqual([]);
  });
});
