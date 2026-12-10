import type { Prisma } from '@prisma/client';
import { dropRulesForLostOwnership, oweDeviceRebuilds } from './owe-rebuild';

type Row = Record<string, any>;

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'OR')
      return (value as Row[]).some((branch) => matches(row, branch));
    if (value !== null && typeof value === 'object') {
      return 'in' in value
        ? value.in.includes(row[key])
        : matches(row[key], value);
    }
    return row[key] === value;
  });
}

const ARTIST = 1;
const OTHER_ARTIST = 2;

function fixture() {
  const device = (
    id: number,
    userId: string,
    removedAt: Date | null = null,
  ) => ({
    id,
    userId,
    removedAt,
    rebuildOwedAt: null as Date | null,
  });
  const devices = [
    device(1, 'a'),
    device(2, 'b'),
    device(3, 'c'),
    device(4, 'a', new Date()),
  ];
  let rules: Row[] = [];
  const albums: Row[] = [];
  const artists: Row[] = [];

  const db = {
    musicDevice: {
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        devices
          .filter((row) => matches(row, where))
          .forEach((row) => Object.assign(row, data));
      },
    },
    musicDeviceRule: {
      findMany: async ({ where }: { where: Row }) =>
        rules
          .map((row) => ({
            ...row,
            device: devices.find((d) => d.id === row.deviceId),
          }))
          .filter((row) => matches(row, where)),
      deleteMany: async ({ where }: { where: Row }) => {
        rules = rules.filter((row) => !matches(row, where));
      },
    },
    userMusicAlbum: {
      findMany: async ({ where }: { where: Row }) =>
        albums.filter((row) => matches(row, where)),
    },
    userMusicArtist: {
      findMany: async ({ where }: { where: Row }) =>
        artists.filter((row) => matches(row, where)),
    },
  } as unknown as Prisma.TransactionClient;

  const addRule = (
    id: number,
    deviceId: number,
    kind: string,
    target: Partial<Record<'albumId' | 'artistId' | 'playlistId', number>> = {},
  ) =>
    rules.push({
      id,
      deviceId,
      kind,
      albumId: null,
      artistId: null,
      playlistId: null,
      ...target,
    });
  const own = (userId: string, albumId: number, artistId: number) =>
    albums.push({ userId, albumId, album: { artistId } });

  return {
    db,
    addRule,
    own,
    follow: (userId: string, artistId: number) =>
      artists.push({ userId, artistId }),
    ruleIds: () => rules.map((row) => row.id),
    owed: () =>
      devices.filter((row) => row.rebuildOwedAt !== null).map((row) => row.id),
  };
}

// This suite exists because both functions only write rows nobody reads back: a rule dropped
// while the artist is still held stops new albums reaching the phone for good, a rule kept
// after ownership is lost keeps the files on it, and a device left unmarked simply never
// changes. None of those raises an error anywhere (Spec 156, REQ-7 REQ-13).
describe('dropRulesForLostOwnership', () => {
  it('keeps an ARTIST rule while the artist is still followed', async () => {
    const f = fixture();
    f.addRule(1, 1, 'ARTIST', { artistId: ARTIST });
    f.follow('a', ARTIST);

    await dropRulesForLostOwnership(f.db, 'a', { artistIds: [ARTIST] });

    expect(f.ruleIds()).toEqual([1]);
    expect(f.owed()).toEqual([]);
  });

  it('keeps an ARTIST rule while an album of the artist is still owned', async () => {
    const f = fixture();
    f.addRule(1, 1, 'ARTIST', { artistId: ARTIST });
    f.own('a', 10, ARTIST);

    await dropRulesForLostOwnership(f.db, 'a', { albumIds: [11] });

    expect(f.ruleIds()).toEqual([1]);
  });

  it('drops the lost album and artist rules of that user only, and owes their devices', async () => {
    const f = fixture();
    f.addRule(1, 1, 'ALBUM', { albumId: 10 });
    f.addRule(2, 1, 'ARTIST', { artistId: ARTIST });
    f.addRule(3, 1, 'ARTIST', { artistId: OTHER_ARTIST });
    f.addRule(4, 2, 'ALBUM', { albumId: 10 });
    f.addRule(5, 1, 'ALL');
    f.follow('a', OTHER_ARTIST);
    f.follow('b', ARTIST);

    await dropRulesForLostOwnership(f.db, 'a', {
      albumIds: [10],
      artistIds: [ARTIST],
    });

    expect(f.ruleIds()).toEqual([3, 4, 5]);
    expect(f.owed()).toEqual([1]);
  });
});

describe('oweDeviceRebuilds', () => {
  it('marks the live devices of an album owner and of every playlist rule', async () => {
    const f = fixture();
    f.own('a', 10, ARTIST);
    f.addRule(1, 3, 'PLAYLIST', { playlistId: 7 });

    await oweDeviceRebuilds(f.db, { albumIds: [10] });

    expect(f.owed()).toEqual([1, 3]);
  });

  it('marks for a playlist only the devices holding it', async () => {
    const f = fixture();
    f.addRule(1, 2, 'PLAYLIST', { playlistId: 7 });
    f.addRule(2, 3, 'PLAYLIST', { playlistId: 8 });

    await oweDeviceRebuilds(f.db, { playlistIds: [7] });

    expect(f.owed()).toEqual([2]);
  });

  it('marks a removed device only when it is named', async () => {
    const f = fixture();

    await oweDeviceRebuilds(f.db, { all: true });
    expect(f.owed()).toEqual([1, 2, 3]);

    await oweDeviceRebuilds(f.db, { deviceIds: [4] });
    expect(f.owed()).toEqual([1, 2, 3, 4]);
  });

  it('marks nothing when nothing is named', async () => {
    const f = fixture();

    await oweDeviceRebuilds(f.db, { albumIds: [], userIds: [] });

    expect(f.owed()).toEqual([]);
  });
});
