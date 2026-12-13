jest.mock('@tus/server', () => ({ Server: class {} }));
jest.mock('@tus/file-store', () => ({ FileStore: class {} }));

import { NotFoundException } from '@nestjs/common';

import { RankingContextService } from './ranking-context.service';

// This service decides two things nobody sees fail: whose titles a search
// argument may reach, and which languages arm the ranking. A lookup that
// ignores the caller leaks another user's title through a search argument,
// and a wrong fallback silently unarms the language requirement so every
// ranking quietly ignores it. The lookups are the real ownership-scoped
// services' contract, so the fakes here refuse by user id exactly as
// findOneFromDb does.
const SPANISH = { iso2: 'es', iso3: 'spa' };
const ENGLISH = { iso2: 'en', iso3: 'eng' };
const JAPANESE = { iso2: 'ja', iso3: 'jpn' };

type Prefs = {
  allowCinemaReleases: boolean;
  audioMandatory: boolean;
  audioLanguages: { iso2: string; iso3: string }[];
  movieTorrentGroups: { name: string }[];
  showTorrentGroups: { name: string }[];
};

function prefs(overrides: Partial<Prefs> = {}): Prefs {
  return {
    allowCinemaReleases: false,
    audioMandatory: false,
    audioLanguages: [],
    movieTorrentGroups: [{ name: 'MovieGroup' }],
    showTorrentGroups: [{ name: 'ShowGroup' }],
    ...overrides,
  };
}

function build(options: {
  prefsByUser?: Record<string, Prefs>;
  titleLanguages?: Record<string, { iso2: string; iso3: string }[]>;
  titleMandatory?: Record<string, boolean>;
  owners?: { userId: string; audioMandatory: boolean; autoAcquire?: boolean }[];
  movieOwners?: {
    userId: string;
    audioMandatory: boolean;
    autoAcquire?: boolean;
    user: {
      acquireTheatrical: boolean;
      acquireDigital: boolean;
      acquirePhysical: boolean;
    };
  }[];
}) {
  const prefsByUser = options.prefsByUser ?? { u1: prefs() };
  const titleLanguages = options.titleLanguages ?? {};
  const titleMandatory = options.titleMandatory ?? {};

  const movies = {
    findOneFromDb: jest.fn(async (id: number, userId: string) =>
      userId === 'u1' && id === 10 ? { id, title: 'Grown Ups' } : null,
    ),
    findAudioMandatoryFor: jest.fn(
      async (userId: string) => titleMandatory[userId] ?? false,
    ),
  };
  const shows = {
    findAudioMandatoryFor: jest.fn(
      async (userId: string) => titleMandatory[userId] ?? false,
    ),
  };
  const seasons = {
    findOneFromDb: jest.fn(async (id: number, userId: string) =>
      userId === 'u1' && id === 20
        ? { id, show: { id: 5, title: 'Show' } }
        : null,
    ),
  };
  const episodes = {
    findOneFromDb: jest.fn(async (id: number, userId: string) =>
      userId === 'u1' && id === 30
        ? { id, season: { show: { id: 5, title: 'Show' } } }
        : null,
    ),
  };
  const preferences = {
    findForUser: jest.fn(
      async (userId: string) => prefsByUser[userId] ?? prefs(),
    ),
  };
  const languages = {
    findMoviePreferredTrackLanguagesFor: jest.fn(
      async (userId: string) => titleLanguages[userId] ?? [],
    ),
    findShowPreferredTrackLanguagesFor: jest.fn(
      async (userId: string) => titleLanguages[userId] ?? [],
    ),
  };
  const prisma = {
    userShow: {
      findMany: jest.fn(async (args: { where: { autoAcquire?: boolean } }) =>
        honourAutoAcquire(options.owners ?? [], args.where),
      ),
    },
    userMovie: {
      findMany: jest.fn(async (args: { where: { autoAcquire?: boolean } }) =>
        honourAutoAcquire(options.movieOwners ?? [], args.where),
      ),
    },
    show: { findUnique: jest.fn(async () => ({ title: 'Show' })) },
    movie: { findUnique: jest.fn(async () => ({ title: 'Grown Ups' })) },
  };

  const service = new RankingContextService(
    movies as never,
    shows as never,
    seasons as never,
    episodes as never,
    preferences as never,
    languages as never,
    prisma as never,
  );
  return { service, movies, seasons, episodes, prisma };
}

// Fake rows carry an optional autoAcquire (absent means the column default, true); the fake
// findMany applies the filter the query asks for, so dropping it from the query changes the result.
function honourAutoAcquire<T extends { autoAcquire?: boolean }>(
  rows: T[],
  where: { autoAcquire?: boolean },
): T[] {
  return where.autoAcquire === true
    ? rows.filter((row) => row.autoAcquire !== false)
    : rows;
}

describe('RankingContextService.forCaller', () => {
  it('refuses a film, season or episode the caller does not hold', async () => {
    const { service } = build({});

    await expect(
      service.forCaller('u2', { movieId: 10 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.forCaller('u2', { seasonId: 20 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.forCaller('u2', { episodeId: 30 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.forCaller('u1', { movieId: 999 }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('asks each ownership lookup on behalf of the caller', async () => {
    const { service, movies, seasons, episodes } = build({});

    await service.forCaller('u1', { movieId: 10 });
    await service.forCaller('u1', { seasonId: 20 });
    await service.forCaller('u1', { episodeId: 30 });

    expect(movies.findOneFromDb).toHaveBeenCalledWith(10, 'u1');
    expect(seasons.findOneFromDb).toHaveBeenCalledWith(20, 'u1');
    expect(episodes.findOneFromDb).toHaveBeenCalledWith(30, 'u1');
  });

  it('carries the searched title so its own words never trip a veto', async () => {
    const { service } = build({});

    expect((await service.forCaller('u1', { movieId: 10 })).mediaTitle).toBe(
      'Grown Ups',
    );
    expect((await service.forCaller('u1', { seasonId: 20 })).mediaTitle).toBe(
      'Show',
    );
    expect((await service.forCaller('u1', { episodeId: 30 })).mediaTitle).toBe(
      'Show',
    );
    expect((await service.forShowOwners(5)).mediaTitle).toBe('Show');
    expect((await service.forMovieOwners(10)).context.mediaTitle).toBe(
      'Grown Ups',
    );
  });

  it('falls back to the global languages and flag when the title has none', async () => {
    const { service } = build({
      prefsByUser: {
        u1: prefs({ audioMandatory: true, audioLanguages: [SPANISH] }),
      },
      titleMandatory: { u1: false },
    });

    const context = await service.forCaller('u1', { episodeId: 30 });

    expect(context.languageRequirement).toEqual({
      mandatory: true,
      languages: [SPANISH],
    });
  });

  it('keeps the title own languages and flag when it has some', async () => {
    const { service } = build({
      prefsByUser: {
        u1: prefs({ audioMandatory: false, audioLanguages: [SPANISH] }),
      },
      titleLanguages: { u1: [JAPANESE] },
      titleMandatory: { u1: true },
    });

    const context = await service.forCaller('u1', { movieId: 10 });

    expect(context.languageRequirement).toEqual({
      mandatory: true,
      languages: [JAPANESE],
    });
  });

  it('applies the caller cinema preference only to a film target', async () => {
    const { service } = build({
      prefsByUser: { u1: prefs({ allowCinemaReleases: false }) },
    });

    expect(
      (await service.forCaller('u1', { movieId: 10 })).allowCinemaReleases,
    ).toBe(false);
    expect(
      (await service.forCaller('u1', { seasonId: 20 })).allowCinemaReleases,
    ).toBe(true);
    expect(
      (await service.forCaller('u1', { episodeId: 30 })).allowCinemaReleases,
    ).toBe(true);
    expect((await service.forCaller('u1', null)).allowCinemaReleases).toBe(
      true,
    );
  });

  it('takes the groups from the scope matching the target kind', async () => {
    const { service } = build({});

    expect(
      (await service.forCaller('u1', { movieId: 10 })).preferredGroups,
    ).toEqual(['MovieGroup']);
    expect(
      (await service.forCaller('u1', { episodeId: 30 })).preferredGroups,
    ).toEqual(['ShowGroup']);
    expect(
      (await service.forCaller('u1', { seasonId: 20 })).preferredGroups,
    ).toEqual(['ShowGroup']);
  });

  it('returns an unarmed context with no groups for a null target', async () => {
    const { service } = build({
      prefsByUser: {
        u1: prefs({ audioMandatory: true, audioLanguages: [SPANISH] }),
      },
    });

    expect(await service.forCaller('u1', null)).toEqual({
      languageRequirement: null,
      preferredGroups: [],
      allowCinemaReleases: true,
    });
  });
});

describe('RankingContextService.forShowOwners', () => {
  it('arms on one owner out of three and unions every owner language, mandatory or not', async () => {
    const { service } = build({
      owners: [
        { userId: 'a', audioMandatory: false },
        { userId: 'b', audioMandatory: true },
        { userId: 'c', audioMandatory: false },
      ],
      prefsByUser: {
        a: prefs({ showTorrentGroups: [{ name: 'G1' }] }),
        b: prefs({ showTorrentGroups: [{ name: 'G2' }] }),
        c: prefs({
          audioLanguages: [JAPANESE],
          showTorrentGroups: [{ name: 'G1' }],
        }),
      },
      titleLanguages: { a: [ENGLISH], b: [SPANISH] },
    });

    const context = await service.forShowOwners(5);

    expect(context.languageRequirement?.mandatory).toBe(true);
    expect(
      context.languageRequirement?.languages.map((l) => l.iso3).sort(),
    ).toEqual(['eng', 'jpn', 'spa']);
    expect(context.preferredGroups.sort()).toEqual(['G1', 'G2']);
    expect(context.allowCinemaReleases).toBe(true);
  });

  it('resolves an owner without title languages through their global preference', async () => {
    const { service } = build({
      owners: [{ userId: 'a', audioMandatory: false }],
      prefsByUser: {
        a: prefs({ audioMandatory: true, audioLanguages: [SPANISH] }),
      },
    });

    const context = await service.forShowOwners(5);

    expect(context.languageRequirement).toEqual({
      mandatory: true,
      languages: [SPANISH],
    });
  });

  it('is not armed when no owner required a language', async () => {
    const { service } = build({
      owners: [
        { userId: 'a', audioMandatory: false },
        { userId: 'b', audioMandatory: false },
      ],
      prefsByUser: { a: prefs(), b: prefs({ audioLanguages: [SPANISH] }) },
    });

    const context = await service.forShowOwners(5);

    expect(context.languageRequirement?.mandatory).toBe(false);
  });
});

describe('RankingContextService.forMovieOwners', () => {
  const off = {
    acquireTheatrical: false,
    acquireDigital: false,
    acquirePhysical: false,
  };

  it('arms on one owner out of three, unions languages and groups, and keeps each owner marks', async () => {
    const { service, prisma } = build({
      movieOwners: [
        {
          userId: 'a',
          audioMandatory: false,
          user: { ...off, acquireDigital: true },
        },
        {
          userId: 'b',
          audioMandatory: true,
          user: { ...off, acquirePhysical: true },
        },
        { userId: 'c', audioMandatory: false, user: off },
      ],
      prefsByUser: {
        a: prefs({
          allowCinemaReleases: true,
          movieTorrentGroups: [{ name: 'G1' }],
        }),
        b: prefs({
          allowCinemaReleases: true,
          movieTorrentGroups: [{ name: 'G2' }],
        }),
        c: prefs({
          allowCinemaReleases: true,
          audioLanguages: [JAPANESE],
          movieTorrentGroups: [{ name: 'G1' }],
        }),
      },
      titleLanguages: { a: [ENGLISH], b: [SPANISH] },
    });

    const { context, owners } = await service.forMovieOwners(10);

    expect(context.languageRequirement?.mandatory).toBe(true);
    expect(
      context.languageRequirement?.languages.map((l) => l.iso3).sort(),
    ).toEqual(['eng', 'jpn', 'spa']);
    expect(context.preferredGroups.sort()).toEqual(['G1', 'G2']);
    expect(
      owners.map((o) => [o.userId, o.acquireDigital, o.acquirePhysical]),
    ).toEqual([
      ['a', true, false],
      ['b', false, true],
      ['c', false, false],
    ]);
    expect(prisma.userMovie.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { movieId: 10, autoAcquire: true },
        orderBy: { createdAt: 'asc' },
      }),
    );
  });

  it('vetoes cinema captures for the whole film when any one owner disallows them', async () => {
    const { service } = build({
      movieOwners: [
        { userId: 'a', audioMandatory: false, user: off },
        { userId: 'b', audioMandatory: false, user: off },
        { userId: 'c', audioMandatory: false, user: off },
      ],
      prefsByUser: {
        a: prefs({ allowCinemaReleases: true }),
        b: prefs({ allowCinemaReleases: false }),
        c: prefs({ allowCinemaReleases: true }),
      },
    });

    const { context, owners } = await service.forMovieOwners(10);

    expect(context.allowCinemaReleases).toBe(false);
    expect(owners.map((o) => o.allowCinemaReleases)).toEqual([
      true,
      false,
      true,
    ]);
  });

  it('allows cinema captures only when every owner allows them', async () => {
    const { service } = build({
      movieOwners: [
        { userId: 'a', audioMandatory: false, user: off },
        { userId: 'b', audioMandatory: false, user: off },
      ],
      prefsByUser: {
        a: prefs({ allowCinemaReleases: true }),
        b: prefs({ allowCinemaReleases: true }),
      },
    });

    expect((await service.forMovieOwners(10)).context.allowCinemaReleases).toBe(
      true,
    );
  });
});

// Spec 109, REQ-15 — this block exists because an owner who switched automatic acquisition off
// for a title would otherwise still contribute their languages and groups to the union the
// sweeps rank with (and could be picked as the attaching owner), with no error anywhere.
describe('RankingContextService owners opted out of automatic acquisition', () => {
  const off = {
    acquireTheatrical: false,
    acquireDigital: true,
    acquirePhysical: false,
  };

  it('leaves an opted-out film owner out of the union and out of the owners list', async () => {
    const { service } = build({
      movieOwners: [
        { userId: 'out', autoAcquire: false, audioMandatory: true, user: off },
        { userId: 'in', autoAcquire: true, audioMandatory: false, user: off },
      ],
      prefsByUser: {
        out: prefs({
          allowCinemaReleases: true,
          movieTorrentGroups: [{ name: 'OUT' }],
        }),
        in: prefs({
          allowCinemaReleases: true,
          movieTorrentGroups: [{ name: 'IN' }],
        }),
      },
      titleLanguages: { out: [JAPANESE], in: [ENGLISH] },
    });

    const { context, owners } = await service.forMovieOwners(10);

    expect(owners.map((o) => o.userId)).toEqual(['in']);
    expect(context.preferredGroups).toEqual(['IN']);
    expect(context.languageRequirement?.mandatory).toBe(false);
    expect(context.languageRequirement?.languages.map((l) => l.iso3)).toEqual([
      'eng',
    ]);
  });

  it('leaves an opted-out series owner out of the union', async () => {
    const { service } = build({
      owners: [
        { userId: 'out', autoAcquire: false, audioMandatory: true },
        { userId: 'in', autoAcquire: true, audioMandatory: false },
      ],
      prefsByUser: {
        out: prefs({ showTorrentGroups: [{ name: 'OUT' }] }),
        in: prefs({ showTorrentGroups: [{ name: 'IN' }] }),
      },
      titleLanguages: { out: [JAPANESE], in: [ENGLISH] },
    });

    const context = await service.forShowOwners(5);

    expect(context.preferredGroups).toEqual(['IN']);
    expect(context.languageRequirement?.mandatory).toBe(false);
    expect(context.languageRequirement?.languages.map((l) => l.iso3)).toEqual([
      'eng',
    ]);
  });
});
