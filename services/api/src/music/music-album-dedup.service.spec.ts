import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { ACTIVE_ROW_WHERE } from '@/music-acquisition/music-source-activity';
import {
  ALBUM_DEDUP_DONE_KEY,
  MusicAlbumDedupService,
} from './music-album-dedup.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import { MusicRegistrationService } from './music-registration.service';

const { ITUNES, MUSICBRAINZ, DISCOGS } = MusicCatalogSource;
const FOLLOWER = 'follower';
const ADDED_AT = new Date('2026-03-04T00:00:00Z');

type CatalogId = { source: MusicCatalogSource; sourceId: string };

interface Track {
  id: number;
  title: string;
  durationMs: number;
  discNumber: number;
  position: number;
  status: string;
  filePath: string | null;
  youtubeChosenByUser: boolean;
  spotifyMatches: { id: string }[];
  downloads: { id: number }[];
}

interface Album {
  id: number;
  artistId: number;
  mbid: string | null;
  source: MusicCatalogSource;
  sourceId: string;
  title: string;
  primaryType: string;
  firstReleaseDate: string;
  barcode: string | null;
  createdAt: Date;
  tracks: Track[];
  users: { userId: string; createdAt: Date }[];
  mediaSources: { id: number }[];
  genreOverrides: { genreId: number }[];
  retags: { status: string }[];
  cleans: { status: string }[];
  editions: CatalogId[];
  aliases: CatalogId[];
}

const sameId = (a: CatalogId, b: CatalogId) =>
  a.source === b.source && a.sourceId === b.sourceId;

// An in-memory music_albums whose relations live inside the row, so deleting an
// album takes them with it as the cascade does, and whose transaction restores
// the previous state when its body throws.
function database() {
  const state = {
    albums: [] as Album[],
    settings: new Map<string, string>(),
  };
  const control = {
    inTransaction: false,
    failDeleteOf: null as number | null,
    onLock: null as (() => void) | null,
  };

  const db = {
    setting: {
      findUnique: jest.fn(async ({ where }) =>
        state.settings.has(where.key)
          ? { key: where.key, value: state.settings.get(where.key) }
          : null,
      ),
      upsert: jest.fn(async ({ where, create }) => {
        state.settings.set(where.key, create.value);
      }),
    },
    musicArtist: {
      findMany: jest.fn(async () =>
        [...new Set(state.albums.map((album) => album.artistId))]
          .sort((a, b) => a - b)
          .map((id) => ({ id })),
      ),
    },
    userMusicArtist: {
      findMany: jest.fn(async () => [{ userId: FOLLOWER }]),
    },
    musicAlbum: {
      findMany: jest.fn(async ({ where }) => {
        const rows = state.albums.filter((album) => {
          if (where.OR) return where.OR.some((id) => sameId(id, album));
          if (where.artistId !== undefined) {
            return album.artistId === where.artistId;
          }
          return typeof where.id === 'number'
            ? album.id === where.id
            : where.id.in.includes(album.id);
        });
        return structuredClone(rows);
      }),
      deleteMany: jest.fn(async ({ where }) => {
        const ids: number[] =
          typeof where.id === 'number' ? [where.id] : where.id.in;
        if (ids.includes(control.failDeleteOf!)) throw new Error('lock wait');
        state.albums = state.albums.filter((album) => !ids.includes(album.id));
      }),
    },
    musicAlbumEdition: {
      findMany: jest.fn(async ({ where }) =>
        state.albums
          .flatMap((album) => album.editions)
          .filter((row) => where.OR.some((id) => sameId(id, row))),
      ),
    },
    musicAlbumAlias: {
      createMany: jest.fn(async ({ data }) => {
        for (const { albumId, ...id } of data) {
          const taken = state.albums.some((album) =>
            album.aliases.some((alias) => sameId(alias, id)),
          );
          if (taken) continue;
          state.albums.find((a) => a.id === albumId)!.aliases.push(id);
        }
      }),
    },
    userMusicAlbum: {
      createMany: jest.fn(async ({ data }) => {
        let count = 0;
        for (const { albumId, userId, createdAt } of data) {
          const album = state.albums.find((a) => a.id === albumId)!;
          if (album.users.some((user) => user.userId === userId)) continue;
          album.users.push({ userId, createdAt });
          count += 1;
        }
        return { count };
      }),
    },
    spotifyTrackMatch: {
      updateMany: jest.fn(async ({ where, data }) => {
        const tracks = state.albums.flatMap((album) => album.tracks);
        const from = tracks.find((track) => track.id === where.trackId)!;
        const to = tracks.find((track) => track.id === data.trackId)!;
        const moved = from.spotifyMatches.splice(0);
        to.spotifyMatches.push(...moved);
        return { count: moved.length };
      }),
    },
    $queryRaw: jest.fn(async () => {
      control.onLock?.();
      return [];
    }),
    $transaction: jest.fn(async (body) => {
      const before = structuredClone(state.albums);
      control.inTransaction = true;
      try {
        return await body(db);
      } catch (error) {
        state.albums = before;
        throw error;
      } finally {
        control.inTransaction = false;
      }
    }),
  };
  return { db, state, control };
}

function album(
  id: number,
  source: MusicCatalogSource,
  overrides: Partial<Album> = {},
  title = 'The Nexus',
): Album {
  return {
    id,
    artistId: 1,
    mbid: source === MUSICBRAINZ ? `mb-${id}` : null,
    source,
    sourceId: source === MUSICBRAINZ ? `mb-${id}` : `${source}-${id}`,
    title,
    primaryType: 'Album',
    firstReleaseDate: '2013-03-22',
    barcode: null,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, id)),
    tracks: ['Afterlife', 'Invincible', 'The Nexus'].map((song, index) => ({
      id: id * 100 + index,
      title: `${title} ${song}`,
      durationMs: 200_000 + index * 1000,
      discNumber: 1,
      position: index + 1,
      status: 'MISSING',
      filePath: null,
      youtubeChosenByUser: false,
      spotifyMatches: [],
      downloads: [],
    })),
    users: [{ userId: FOLLOWER, createdAt: ADDED_AT }],
    mediaSources: [],
    genreOverrides: [],
    retags: [],
    cleans: [],
    editions: [],
    aliases: [],
    ...overrides,
  };
}

// This suite exists because the one-time normalization fails with nothing to
// notice: a fold that deletes before it moves drops an owner or a playlist match
// through a cascade, a half-applied group leaves rows nobody can tell apart, a
// marker written over a skipped artist means its duplicates are never folded,
// and a download started mid-pass vanishes with the row it was attached to
// (Spec 150, REQ-8 REQ-9 NFR-2 NFR-3).
describe('MusicAlbumDedupService', () => {
  let fake: ReturnType<typeof database>;
  let held: Set<number>;
  let redis: { del: jest.Mock; expire: jest.Mock };
  let enrichment: { adoptMusicBrainz: jest.Mock };
  let service: MusicAlbumDedupService;

  beforeEach(() => {
    fake = database();
    held = new Set();
    redis = { del: jest.fn(), expire: jest.fn() };
    enrichment = { adoptMusicBrainz: jest.fn().mockResolvedValue(true) };
    service = new MusicAlbumDedupService(
      fake.db as unknown as PrismaService,
      redis as unknown as RedisService,
      {
        claimDiscography: jest.fn(async (id: number) => !held.has(id)),
      } as unknown as MusicRegistrationService,
      enrichment as unknown as MusicEnrichmentService,
    );
  });

  const add = (...albums: Album[]) => fake.state.albums.push(...albums);
  const ids = () =>
    fake.state.albums.map((row) => row.id).sort((a, b) => a - b);
  const row = (id: number) => fake.state.albums.find((a) => a.id === id)!;
  const marked = () => fake.state.settings.has(ALBUM_DEDUP_DONE_KEY);

  it('moves every owner, playlist match and catalog id to the survivor', async () => {
    const folded = album(2, MUSICBRAINZ, {
      users: [
        { userId: FOLLOWER, createdAt: ADDED_AT },
        { userId: 'other', createdAt: ADDED_AT },
      ],
      aliases: [{ source: DISCOGS, sourceId: 'joined-earlier' }],
    });
    folded.tracks[1].spotifyMatches = [{ id: 'match' }];
    add(album(1, ITUNES, { mediaSources: [{ id: 1 }] }), folded);

    await service.normalize();

    expect(ids()).toEqual([1]);
    expect(row(1).users).toContainEqual({
      userId: 'other',
      createdAt: ADDED_AT,
    });
    expect(row(1).tracks[1].spotifyMatches).toEqual([{ id: 'match' }]);
    expect(row(1).aliases).toEqual([
      { source: MUSICBRAINZ, sourceId: 'mb-2' },
      { source: DISCOGS, sourceId: 'joined-earlier' },
    ]);
    expect(redis.del).toHaveBeenCalledWith('music:discography:1');
    expect(marked()).toBe(true);
  });

  it('remembers the collections and the MusicBrainz match of a folded row', async () => {
    const started = album(1, MUSICBRAINZ, { mbid: null, sourceId: 'spot' });
    started.source = MusicCatalogSource.SPOTIFY;
    started.mediaSources = [{ id: 1 }];
    add(
      started,
      album(2, ITUNES, {
        mbid: 'group',
        editions: [{ source: ITUNES, sourceId: 'deluxe' }],
      }),
    );

    await service.normalize();

    expect(row(1).aliases).toEqual([
      { source: ITUNES, sourceId: 'ITUNES-2' },
      { source: ITUNES, sourceId: 'deluxe' },
      { source: MUSICBRAINZ, sourceId: 'group' },
    ]);
    expect(enrichment.adoptMusicBrainz).toHaveBeenCalledWith(1);
  });

  it('leaves a group that throws intact and folds the next one', async () => {
    const folded = album(2, MUSICBRAINZ, {
      users: [{ userId: 'other', createdAt: ADDED_AT }],
    });
    folded.tracks[0].spotifyMatches = [{ id: 'match' }];
    add(
      album(1, ITUNES, { mediaSources: [{ id: 1 }] }),
      folded,
      album(3, ITUNES, {}, 'Maximalism'),
      album(4, MUSICBRAINZ, {}, 'Maximalism'),
    );
    fake.control.failDeleteOf = 2;

    await service.normalize();

    expect(ids()).toEqual([1, 2, 3]);
    expect(row(2).tracks[0].spotifyMatches).toEqual([{ id: 'match' }]);
    expect(row(1).users.map((user) => user.userId)).toEqual([FOLLOWER]);
    expect(marked()).toBe(false);
  });

  it('skips an artist whose discography claim is held and writes no marker', async () => {
    add(
      album(1, ITUNES),
      album(2, MUSICBRAINZ),
      album(3, ITUNES, { artistId: 2 }),
      album(4, MUSICBRAINZ, { artistId: 2 }),
    );
    held.add(1);

    await service.normalize();

    expect(ids()).toEqual([1, 2, 3]);
    expect(redis.del).not.toHaveBeenCalledWith('music:discography:1');
    expect(marked()).toBe(false);
  });

  it('keeps the fold when the MusicBrainz match throws, and matches only after the commit', async () => {
    const seen: [boolean, number[]][] = [];
    enrichment.adoptMusicBrainz.mockImplementation(async () => {
      seen.push([fake.control.inTransaction, ids()]);
      throw new Error('503');
    });
    add(album(1, ITUNES), album(2, MUSICBRAINZ));

    await service.normalize();

    expect(seen).toEqual([[false, [1]]]);
    expect(ids()).toEqual([1]);
    expect(row(1).aliases).toEqual([{ source: MUSICBRAINZ, sourceId: 'mb-2' }]);
    expect(marked()).toBe(true);
  });

  it('changes nothing once the marker is written', async () => {
    fake.state.settings.set(ALBUM_DEDUP_DONE_KEY, '2026-12-09T00:00:00.000Z');
    add(
      album(1, ITUNES),
      album(2, MUSICBRAINZ),
      album(3, DISCOGS, {}, 'Promo'),
    );

    await service.normalize();

    expect(ids()).toEqual([1, 2, 3]);
    expect(fake.db.musicArtist.findMany).not.toHaveBeenCalled();
  });

  it('retries a group with work in flight on a later boot', async () => {
    const busy = album(1, ITUNES, { retags: [{ status: 'RUNNING' }] });
    add(busy, album(2, MUSICBRAINZ));

    await service.normalize();

    expect(ids()).toEqual([1, 2]);
    expect(marked()).toBe(false);
  });

  it('reads acquisition in flight through the shared definition', async () => {
    const downloading = album(1, ITUNES, { mediaSources: [{ id: 1 }] });
    downloading.tracks[0].downloads = [{ id: 9 }];
    add(downloading, album(2, MUSICBRAINZ));

    await service.normalize();

    const [[query]] = fake.db.musicAlbum.findMany.mock.calls as any;
    expect(query.select.tracks.select.downloads.where).toBe(ACTIVE_ROW_WHERE);
    expect(ids()).toEqual([1, 2]);
    expect(marked()).toBe(false);
  });

  it('finishes over a group it can never fold', async () => {
    add(
      album(1, ITUNES, { mediaSources: [{ id: 1 }] }),
      album(2, MUSICBRAINZ, { mediaSources: [{ id: 2 }] }),
    );

    await service.normalize();

    expect(ids()).toEqual([1, 2]);
    expect(marked()).toBe(true);
  });

  it('drops an untouched Discogs discography row', async () => {
    add(album(1, ITUNES), album(2, DISCOGS, {}, 'Promo'));

    await service.normalize();

    expect(ids()).toEqual([1]);
    expect(marked()).toBe(true);
  });

  it('never deletes a row holding a hand-picked video', async () => {
    const chosen = album(2, MUSICBRAINZ);
    const promo = album(3, DISCOGS, {}, 'Promo');
    chosen.tracks[0].youtubeChosenByUser = true;
    promo.tracks[0].youtubeChosenByUser = true;
    add(album(1, ITUNES), chosen, promo);

    await service.normalize();

    expect(ids()).toEqual([2, 3]);
    expect(row(2).tracks[0].youtubeChosenByUser).toBe(true);
  });

  it.each([
    ['a row being folded', album(2, MUSICBRAINZ)],
    ['a Discogs row being dropped', album(2, DISCOGS, {}, 'Promo')],
  ])('keeps %s that gains a source mid-pass', async (_, target) => {
    add(album(1, ITUNES, { mediaSources: [{ id: 1 }] }), target);
    fake.control.onLock = () => {
      row(2).mediaSources = [{ id: 2 }];
    };

    await service.normalize();

    expect(ids()).toEqual([1, 2]);
    expect(marked()).toBe(false);
  });
});
