import { PrismaClient } from '@prisma/client';
import { seedProduction } from './production-seed';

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
  const LEGACY_KEY_ENV = ['TMDB', 'OPENSUBTITLES', 'FANART'].map((name) => `${name}_API_KEY`);
  const originalEnv = Object.fromEntries(
    ['ADMIN_USER', 'ADMIN_PASSWORD', ...LEGACY_KEY_ENV].map((name) => [name, process.env[name]]),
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

  type FakePrisma = PrismaClient & { __settings: Map<string, { key: string; value: string }> };

  function makeFakePrisma(existingSettings: Record<string, string> = {}): FakePrisma {
    const languages = new Map<string, unknown>();
    const users = new Map<string, unknown>();
    const settings = new Map<string, { key: string; value: string }>();
    for (const [key, value] of Object.entries(existingSettings)) {
      settings.set(key, { key, value });
    }

    return {
      language: {
        findUnique: async ({ where: { tag } }: { where: { tag: string } }) => languages.get(tag) ?? null,
        create: async ({ data }: { data: { tag: string } }) => {
          languages.set(data.tag, data);
          return data;
        },
      },
      user: {
        upsert: async ({ where: { username }, create }: { where: { username: string }; create: unknown }) => {
          if (!users.has(username)) {
            users.set(username, create);
          }
          return users.get(username);
        },
      },
      setting: {
        findUnique: async ({ where: { key } }: { where: { key: string } }) => settings.get(key) ?? null,
        create: async ({ data }: { data: { key: string; value: string } }) => {
          settings.set(data.key, data);
          return data;
        },
        update: async ({ where: { key }, data }: { where: { key: string }; data: { value: string } }) => {
          const updated = { key, value: data.value };
          settings.set(key, updated);
          return updated;
        },
      },
      __settings: settings,
    } as unknown as FakePrisma;
  }

  // Spec 133, REQ-6 REQ-8 REQ-9 AC-8
  it('creates the third-party keys empty, ignoring a value left in the environment, and TheAudioDB at 123', async () => {
    for (const name of LEGACY_KEY_ENV) process.env[name] = 'fake-leftover-env-key';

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

    expect(prisma.__settings.get('movie_db_api_key')?.value).toBe('the-users-real-key');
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
    prisma.__settings.set('theaudiodb_api_key', { key: 'theaudiodb_api_key', value: '' });

    await seedProduction(prisma);

    expect(prisma.__settings.get('theaudiodb_api_key')?.value).toBe('');
  });

  it('fails if the loop were a bare upsert: re-running must not clobber a stored value', async () => {
    const prisma = makeFakePrisma();
    await seedProduction(prisma);

    prisma.__settings.set('movie_db_api_key', { key: 'movie_db_api_key', value: 'user-edited-key' });
    prisma.__settings.set('theaudiodb_api_key', { key: 'theaudiodb_api_key', value: 'fake-own-key' });

    await seedProduction(prisma);

    expect(prisma.__settings.get('movie_db_api_key')?.value).toBe('user-edited-key');
    expect(prisma.__settings.get('theaudiodb_api_key')?.value).toBe('fake-own-key');
  });
});
