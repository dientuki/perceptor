import { PrismaClient } from '@prisma/client';
import { seedProduction } from './production-seed';
import { seedUsers } from '../../../prisma/seeds/users';
import { UsersService } from '../../users/users.service';
import { SessionService } from '../../auth/session.service';
import { PrismaService } from '../../prisma/prisma.service';

type FakeUser = {
  id: string;
  username: string;
  name: string;
  password: string;
  isAdmin: boolean;
  isEnabled: boolean;
};

type FakePrisma = PrismaClient & {
  __settings: Map<string, { key: string; value: string }>;
  __languages: Map<string, unknown>;
  __users: Map<string, FakeUser>;
};

function makeFakePrisma(
  existingSettings: Record<string, string> = {},
): FakePrisma {
  const languages = new Map<string, unknown>();
  const users = new Map<string, FakeUser>();
  const settings = new Map<string, { key: string; value: string }>();
  for (const [key, value] of Object.entries(existingSettings)) {
    settings.set(key, { key, value });
  }
  let nextUserId = 1;

  const findUser = (where: {
    id?: string;
    username?: string;
  }): FakeUser | undefined => {
    if (where.id !== undefined) return users.get(where.id);
    return [...users.values()].find((user) => user.username === where.username);
  };

  return {
    language: {
      findUnique: async ({ where: { tag } }: { where: { tag: string } }) =>
        languages.get(tag) ?? null,
      create: async ({ data }: { data: { tag: string } }) => {
        languages.set(data.tag, data);
        return data;
      },
    },
    user: {
      count: async ({ where = {} }: { where?: Partial<FakeUser> } = {}) =>
        [...users.values()].filter((user) =>
          Object.entries(where).every(
            ([field, value]) => user[field as keyof FakeUser] === value,
          ),
        ).length,
      findUnique: async ({
        where,
      }: {
        where: { id?: string; username?: string };
      }) => {
        const user = findUser(where);
        return user ? { ...user } : null;
      },
      create: async ({
        data,
      }: {
        data: Partial<FakeUser> & { username: string };
      }) => {
        if (findUser({ username: data.username }))
          throw new Error(`unique violation: ${data.username}`);
        const user: FakeUser = {
          id: String(nextUserId++),
          name: '',
          password: '',
          isAdmin: false,
          isEnabled: true,
          ...data,
        };
        users.set(user.id, user);
        return { ...user };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<FakeUser>;
      }) => {
        const user = users.get(where.id);
        if (!user) throw new Error(`no user ${where.id}`);
        const updated = { ...user, ...data };
        users.set(updated.id, updated);
        return { ...updated };
      },
    },
    setting: {
      findUnique: async ({ where: { key } }: { where: { key: string } }) =>
        settings.get(key) ?? null,
      create: async ({ data }: { data: { key: string; value: string } }) => {
        settings.set(data.key, data);
        return data;
      },
      update: async ({
        where: { key },
        data,
      }: {
        where: { key: string };
        data: { value: string };
      }) => {
        const updated = { key, value: data.value };
        settings.set(key, updated);
        return updated;
      },
    },
    __settings: settings,
    __languages: languages,
    __users: users,
  } as unknown as FakePrisma;
}

// This suite exists because otherwise a regression from the create-only
// settings loop to a bare `upsert` fails with no error anywhere: the
// production seed now runs on *every* boot (Spec 049, REQ-10 REQ-11), so an `upsert`
// would silently wipe a user's `movie_db_api_key` (or any other configured
// setting) back to its seed default on the next update, and the app would
// start failing TMDB calls with 401 with nothing in any log pointing at the
// seed as the cause. Since spec 133 it also pins the third-party keys: a value
// left in an old `.env` must never reach a Setting, and an administrator who
// empties `theaudiodb_api_key` must not have `123` refilled on the next boot,
// which would call TheAudioDB again with nothing saying why. Driven against a
// fake, in-memory Prisma client — real enough to exercise
// findUnique/create/update, without needing a database — because the property
// under test is the branching logic itself, not anything Prisma does for us.
describe('seedProduction — settings create-only loop', () => {
  const LEGACY_KEY_ENV = ['TMDB', 'OPENSUBTITLES', 'FANART'].map(
    (name) => `${name}_API_KEY`,
  );
  const originalEnv = Object.fromEntries(
    ['ADMIN_USER', 'ADMIN_PASSWORD', ...LEGACY_KEY_ENV].map((name) => [
      name,
      process.env[name],
    ]),
  );

  beforeEach(() => {
    process.env.ADMIN_USER = 'admin';
    process.env.ADMIN_PASSWORD = 'changeme';
  });

  afterEach(() => {
    for (const [name, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  // Spec 133, REQ-6 REQ-8 REQ-9 AC-8
  it('creates the third-party keys empty, ignoring a value left in the environment, and TheAudioDB at 123', async () => {
    for (const name of LEGACY_KEY_ENV)
      process.env[name] = 'fake-leftover-env-key';

    const prisma = makeFakePrisma();
    await seedProduction(prisma);

    expect(prisma.__settings.get('movie_db_api_key')?.value).toBe('');
    expect(prisma.__settings.get('opensubtitles_api_key')?.value).toBe('');
    expect(prisma.__settings.get('fanart_client_key')?.value).toBe('');
    expect(prisma.__settings.get('theaudiodb_api_key')?.value).toBe('123');
  });

  // Spec 133, AC-9
  it('leaves an existing key holding a user value untouched', async () => {
    const prisma = makeFakePrisma({ movie_db_api_key: 'the-users-real-key' });
    await seedProduction(prisma);

    expect(prisma.__settings.get('movie_db_api_key')?.value).toBe(
      'the-users-real-key',
    );
  });

  it('backfills an existing key that is still empty', async () => {
    const prisma = makeFakePrisma({ path_movies: '' });
    await seedProduction(prisma);

    expect(prisma.__settings.get('path_movies')?.value).toBe('Movies');
  });

  // Spec 133, AC-13
  it('creates theaudiodb_api_key at 123 on an existing installation that lacks it', async () => {
    const prisma = makeFakePrisma({ movie_db_api_key: 'the-users-real-key' });
    await seedProduction(prisma);

    expect(prisma.__settings.get('theaudiodb_api_key')?.value).toBe('123');
  });

  // Spec 133, REQ-9
  it('keeps an emptied theaudiodb_api_key empty on the next boot', async () => {
    const prisma = makeFakePrisma();
    await seedProduction(prisma);
    prisma.__settings.set('theaudiodb_api_key', {
      key: 'theaudiodb_api_key',
      value: '',
    });

    await seedProduction(prisma);

    expect(prisma.__settings.get('theaudiodb_api_key')?.value).toBe('');
  });

  it('fails if the loop were a bare upsert: re-running must not clobber a stored value', async () => {
    const prisma = makeFakePrisma();
    await seedProduction(prisma);

    prisma.__settings.set('movie_db_api_key', {
      key: 'movie_db_api_key',
      value: 'user-edited-key',
    });
    prisma.__settings.set('theaudiodb_api_key', {
      key: 'theaudiodb_api_key',
      value: 'fake-own-key',
    });

    await seedProduction(prisma);

    expect(prisma.__settings.get('movie_db_api_key')?.value).toBe(
      'user-edited-key',
    );
    expect(prisma.__settings.get('theaudiodb_api_key')?.value).toBe(
      'fake-own-key',
    );
  });
});

// This suite exists because otherwise a boot silently makes a user an
// administrator: the production seed runs on every api start (Spec 049,
// REQ-10), and when it matched its row by username alone, anyone who renamed
// themselves to the freed `ADMIN_USER` name became an administrator on the
// next restart, with no admin action and no log line (`AdminGuard` reads
// `isAdmin` from the database, so it took effect at once). The fake has no
// `upsert` on purpose, so a regression back to one throws here. The renames go
// through the real `UsersService.updateProfile`, the path the audit used.
describe('seedProduction — administrator user step', () => {
  const originalEnv = Object.fromEntries(
    ['ADMIN_USER', 'ADMIN_PASSWORD'].map((name) => [name, process.env[name]]),
  );

  beforeEach(() => {
    process.env.ADMIN_USER = 'admin';
    process.env.ADMIN_PASSWORD = 'changeme';
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const [name, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const usersByName = (prisma: FakePrisma) =>
    Object.fromEntries(
      [...prisma.__users.values()].map((user) => [user.username, user]),
    );

  const snapshot = (prisma: FakePrisma) =>
    structuredClone([...prisma.__users.entries()]);

  // Spec 134, AC-1 REQ-1
  it('does not promote a regular user who renamed themselves to the freed ADMIN_USER name', async () => {
    const prisma = makeFakePrisma();
    const users = new UsersService(
      prisma as unknown as PrismaService,
      {} as SessionService,
    );

    await seedProduction(prisma);
    const admin = usersByName(prisma).admin;
    const mallory = await prisma.user.create({
      data: { username: 'mallory', name: 'Mallory', password: 'hash' },
    });

    await users.updateProfile(admin.id, { username: 'juan', name: 'Juan' });
    await users.updateProfile(mallory.id, {
      username: 'admin',
      name: 'Mallory',
    });
    await seedProduction(prisma);

    const byName = usersByName(prisma);
    expect(byName.admin.id).toBe(mallory.id);
    expect(byName.admin.isAdmin).toBe(false);
    expect(
      [...prisma.__users.values()]
        .filter((user) => user.isAdmin)
        .map((user) => user.username),
    ).toEqual(['juan']);
    expect(prisma.__users.size).toBe(2);
  });

  // Spec 134, AC-2 NFR-1
  it('creates exactly one administrator named ADMIN_USER on an empty table', async () => {
    process.env.ADMIN_USER = 'operator';
    const prisma = makeFakePrisma();

    await seedProduction(prisma);

    const rows = [...prisma.__users.values()];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      username: 'operator',
      name: 'Admin',
      isAdmin: true,
      isEnabled: true,
    });
  });

  // Spec 134, AC-3 REQ-2
  it('creates nothing when an administrator exists under another name', async () => {
    const prisma = makeFakePrisma();
    await prisma.user.create({
      data: { username: 'juan', name: 'Juan', password: 'hash', isAdmin: true },
    });
    const before = snapshot(prisma);

    await seedUsers(prisma);

    expect(snapshot(prisma)).toEqual(before);
  });

  // Spec 134, REQ-2
  it('counts a disabled administrator as present and creates nothing', async () => {
    const prisma = makeFakePrisma();
    await prisma.user.create({
      data: {
        username: 'juan',
        name: 'Juan',
        password: 'hash',
        isAdmin: true,
        isEnabled: false,
      },
    });
    const before = snapshot(prisma);

    await seedUsers(prisma);

    expect(snapshot(prisma)).toEqual(before);
  });

  // Spec 134, AC-4 NFR-2
  it('leaves the user table identical across three consecutive seeds', async () => {
    const prisma = makeFakePrisma();
    await seedProduction(prisma);
    const afterFirst = snapshot(prisma);

    await seedProduction(prisma);
    await seedProduction(prisma);

    expect(snapshot(prisma)).toEqual(afterFirst);
    expect(prisma.__users.size).toBe(1);
  });

  // Spec 134, AC-5 REQ-3 NFR-3
  it('warns, promotes nobody and still seeds languages and settings when no admin exists and the name is taken', async () => {
    const warn = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    const prisma = makeFakePrisma();
    await prisma.user.create({
      data: { username: 'admin', name: 'Mallory', password: 'hash' },
    });
    const before = snapshot(prisma);

    await expect(seedProduction(prisma)).resolves.toBeUndefined();

    expect(snapshot(prisma)).toEqual(before);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('"admin"');
    expect(prisma.__languages.size).toBeGreaterThan(0);
    expect(prisma.__settings.get('path_movies')?.value).toBe('Movies');
  });
});
