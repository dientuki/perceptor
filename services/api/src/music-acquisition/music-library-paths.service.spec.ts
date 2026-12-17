import { ForbiddenException } from '@nestjs/common';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { MediaRootConfig } from '@/media-roots/media-roots.types';
import type { PrismaService } from '@/prisma/prisma.service';
import type { SettingsService } from '@/settings/settings.service';
import { MusicLibraryPathsService } from './music-library-paths.service';

// This suite exists because the library folder and the held-file check fail with no
// error anywhere: a case-sensitive comparison splits `Daft Punk/Discovery` into a second
// `Daft punk/discovery` folder, a held check that only looks for the target extension
// downloads a hand-kept MP3 album again, and a listing that follows a symlink reads (and
// adopts) files outside the library root. It runs against a real mkdtemp with real
// symlinks, the media-roots.service.spec.ts posture, because mocking readdir would
// defeat the point.

type Album = {
  id: number;
  libraryFolder: string | null;
  title: string;
  titleOverride?: string | null;
  firstReleaseDate: string | null;
  compilation?: boolean;
  artist: { name: string; nameOverride?: string | null; mbid: string };
};

function fakePrisma(albums: Album[], discs: Record<number, number[]>) {
  const find = (id: number) => {
    const album = albums.find((a) => a.id === id);
    if (!album) throw new Error(`album ${id} not found`);
    return album;
  };
  return {
    musicAlbum: {
      findUniqueOrThrow: jest.fn(
        async ({ where }: { where: { id: number } }) => ({ ...find(where.id) }),
      ),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: number; libraryFolder: null };
          data: { libraryFolder: string };
        }) => {
          const album = find(where.id);
          if (album.libraryFolder !== null) return { count: 0 };
          album.libraryFolder = data.libraryFolder;
          return { count: 1 };
        },
      ),
    },
    musicTrack: {
      findMany: jest.fn(async ({ where }: { where: { albumId: number } }) =>
        (discs[where.albumId] ?? []).map((discNumber) => ({ discNumber })),
      ),
    },
  };
}

describe('MusicLibraryPathsService', () => {
  let baseDir: string;
  let library: string;
  let outside: string;
  let settings: Record<string, string>;
  let albums: Album[];
  let service: MusicLibraryPathsService;

  const discovery: Album = {
    id: 1,
    libraryFolder: null,
    title: 'discovery',
    firstReleaseDate: '2001-03-12',
    artist: { name: 'Daft punk', mbid: 'daft-punk' },
  };

  beforeAll(async () => {
    baseDir = await mkdtemp(join(tmpdir(), 'music-library-paths-spec-'));
    library = join(baseDir, 'library');
    outside = join(baseDir, 'outside');
    await mkdir(join(library, 'Music', 'Daft Punk', 'Discovery'), {
      recursive: true,
    });
    await mkdir(join(library, 'Music', 'Metallica', 'SM', 'Disc 2'), {
      recursive: true,
    });
    await mkdir(join(outside, 'Album'), { recursive: true });
    await writeFile(join(outside, 'Album', '01 Stolen.mp3'), 'x');
    await writeFile(join(outside, '03 Stolen.mp3'), 'x');
    await symlink(outside, join(library, 'Music', 'Escape'));
    await symlink(
      join(outside, '03 Stolen.mp3'),
      join(library, 'Music', 'Daft Punk', 'Discovery', '03 Link.mp3'),
    );
    for (const name of [
      '07 Superheroes (Live).mp3',
      '7 Short Prefix.mp3',
      '08 Cover.jpg',
      '09 Unfinished.opus.part',
      '10 Lyrics.txt',
    ]) {
      await writeFile(
        join(library, 'Music', 'Daft Punk', 'Discovery', name),
        'x',
      );
    }
    await mkdir(
      join(library, 'Music', 'Daft Punk', 'Discovery', '11 A Folder.mp3'),
    );
    await writeFile(
      join(
        library,
        'Music',
        'Metallica',
        'SM',
        'Disc 2',
        '09 - Enter Sandman.FLAC',
      ),
      'x',
    );
    await writeFile(
      join(library, 'Music', 'Metallica', 'SM', '09 - Enter Sandman.mp3'),
      'x',
    );
  });

  afterAll(async () => {
    await rm(baseDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    settings = {
      path_music: 'Music',
      music_library_layout: 'perceptor',
      music_compilations_folder: 'Recopilaciones',
    };
    albums = [
      { ...discovery },
      {
        id: 2,
        libraryFolder: null,
        title: 'Some Album',
        firstReleaseDate: null,
        artist: { name: 'Escape', mbid: 'escape' },
      },
      {
        id: 3,
        libraryFolder: null,
        title: 'S&M',
        firstReleaseDate: '1999-11-23',
        artist: { name: 'Metallica', mbid: 'metallica' },
      },
    ];
    const roots: MediaRootConfig[] = [
      {
        id: 'library',
        label: 'Biblioteca',
        hostPath: '/host/library',
        containerPath: library,
      },
      {
        id: 'downloads',
        label: 'Descargas',
        hostPath: '/host/downloads',
        containerPath: join(baseDir, 'dl'),
      },
    ];
    const prisma = fakePrisma(albums, {
      1: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      2: [1],
      3: [1, 1, 2, 2],
    });
    service = new MusicLibraryPathsService(
      prisma as unknown as PrismaService,
      { getMap: async () => settings } as unknown as SettingsService,
      new MediaRootsService(roots),
    );
  });

  describe('folderFor', () => {
    it('reuses an existing Daft Punk/Discovery for Daft punk discovery, matched case-insensitively', async () => {
      await expect(service.folderFor(1)).resolves.toBe(
        'Music/Daft Punk/Discovery',
      );
    });

    it('keeps the computed spelling below the first segment that does not exist yet', async () => {
      settings.music_library_layout = 'album_year';
      await expect(service.folderFor(1)).resolves.toBe(
        'Music/Daft Punk/discovery (2001)',
      );
    });

    it('returns the stored folder untouched once the album has one, whatever the settings say', async () => {
      albums[0].libraryFolder = 'Old/daft punk/Discovery';
      settings.path_music = 'Elsewhere';
      await expect(service.folderFor(1)).resolves.toBe(
        'Old/daft punk/Discovery',
      );
    });

    // Spec 154, REQ-3
    it('files a compilation with no MusicBrainz id under the compilations folder', async () => {
      albums[0].compilation = true;
      albums[0].artist = { name: 'Various Artists', mbid: '' };

      await expect(service.folderFor(1)).resolves.toBe(
        'Music/Recopilaciones/discovery',
      );
    });

    // Spec 154, REQ-8
    it('keeps the folder of the first filing when the compilation flag flips afterwards', async () => {
      await service.fixFolder(1, await service.folderFor(1));
      albums[0].compilation = true;

      await expect(service.folderFor(1)).resolves.toBe(
        'Music/Daft Punk/Discovery',
      );
    });

    // Spec 144, REQ-17 AC-20
    it('files an unfiled album under its hand title, not the catalog one', async () => {
      albums[0].titleOverride = 'Nueva';

      await expect(service.folderFor(1)).resolves.toBe('Music/Daft Punk/Nueva');
    });

    // Spec 169, REQ-9
    it('files a new album under the artist hand name, and keeps a stored folder as is', async () => {
      albums[0].artist.nameOverride = 'Daft Punk (hand)';
      await expect(service.folderFor(1)).resolves.toBe(
        'Music/Daft Punk (hand)/discovery',
      );

      albums[0].libraryFolder = 'Music/Daft Punk/Discovery';
      await expect(service.folderFor(1)).resolves.toBe(
        'Music/Daft Punk/Discovery',
      );
    });

    it('refuses a folder that would go through a symlink pointing outside the root', async () => {
      await expect(service.folderFor(2)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  // These tests exist because the rename target is the one folder name the worker is told to
  // create: a parent re-derived from the artist name instead of the stored folder, a year suffix
  // lost, or an unchanged segment reported as a change would rename into the wrong place or make
  // a pointless rename, with no error anywhere (Spec 144, REQ-19).
  describe('renamedFolder', () => {
    it.each([
      ['perceptor', 'Music/Daft Punk/Homework'],
      ['album_year', 'Music/Daft Punk/Homework (2001)'],
      ['disc_folders', 'Music/Daft Punk/Homework (2001)'],
    ])(
      'recomputes only the last segment under the %s layout',
      async (layout, to) => {
        albums[0].libraryFolder = 'Music/Daft Punk/Discovery';
        settings.music_library_layout = layout;

        await expect(service.renamedFolder(1, 'Homework')).resolves.toEqual({
          from: 'Music/Daft Punk/Discovery',
          to,
        });
      },
    );

    it('keeps the stored parent, including a case-folded artist folder', async () => {
      albums[0].libraryFolder = 'Music/daft punk/Discovery';

      await expect(service.renamedFolder(1, 'Homework')).resolves.toEqual({
        from: 'Music/daft punk/Discovery',
        to: 'Music/daft punk/Homework',
      });
    });

    it('keeps a compilation under its folder', async () => {
      albums[0].libraryFolder = 'Music/Recopilaciones/Hits';
      albums[0].compilation = true;

      await expect(service.renamedFolder(1, 'Greatest')).resolves.toEqual({
        from: 'Music/Recopilaciones/Hits',
        to: 'Music/Recopilaciones/Greatest',
      });
    });

    it('answers null when the segment does not change', async () => {
      albums[0].libraryFolder = 'Music/Daft Punk/Discovery';

      await expect(service.renamedFolder(1, 'Discovery')).resolves.toBeNull();
    });

    it('answers null for an album with no library folder', async () => {
      await expect(service.renamedFolder(1, 'Homework')).resolves.toBeNull();
    });
  });

  describe('targetTaken', () => {
    it('reads an existing folder as taken', async () => {
      await expect(
        service.targetTaken('Music/Daft Punk/Discovery', 'Music/Metallica/SM'),
      ).resolves.toBe(true);
    });

    it('reads a missing folder as free', async () => {
      await expect(
        service.targetTaken(
          'Music/Daft Punk/Homework',
          'Music/Daft Punk/Discovery',
        ),
      ).resolves.toBe(false);
    });

    it('reads the source itself (same device and inode) as free, for a case-only rename', async () => {
      await expect(
        service.targetTaken(
          'Music/Daft Punk/Discovery',
          'Music/Daft Punk/Discovery',
        ),
      ).resolves.toBe(false);
    });
  });

  describe('fixFolder', () => {
    it('keeps the first folder written, so two callers agree', async () => {
      await expect(
        service.fixFolder(1, 'Music/Daft Punk/Discovery'),
      ).resolves.toBe('Music/Daft Punk/Discovery');
      await expect(
        service.fixFolder(1, 'Music/Daft punk/discovery'),
      ).resolves.toBe('Music/Daft Punk/Discovery');
    });
  });

  describe('heldFile', () => {
    const track = (position: number, title = 'Anything') => ({
      albumId: 1,
      discNumber: 1,
      position,
      title,
    });

    it('finds a held .mp3 for a track whose target is Opus, whatever its title', async () => {
      await expect(
        service.heldFile(track(7, 'Superheroes'), 'Music/Daft Punk/Discovery'),
      ).resolves.toBe('Music/Daft Punk/Discovery/07 Superheroes (Live).mp3');
    });

    it('ignores a non-audio file, a scratch file and a directory that carry the prefix', async () => {
      for (const position of [8, 9, 10, 11]) {
        await expect(
          service.heldFile(track(position), 'Music/Daft Punk/Discovery'),
        ).resolves.toBeNull();
      }
    });

    it('does not count a symlink pointing outside the root as a held file', async () => {
      await expect(
        service.heldFile(track(3), 'Music/Daft Punk/Discovery'),
      ).resolves.toBeNull();
    });

    it('reads a missing folder as not held', async () => {
      await expect(
        service.heldFile(track(7), 'Music/Daft Punk/Homework'),
      ).resolves.toBeNull();
    });

    it('refuses to list a folder reached through a symlink pointing outside the root', async () => {
      await expect(
        service.heldFile(
          { albumId: 2, discNumber: 1, position: 1, title: 'Stolen' },
          'Music/Escape/Album',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('looks inside Disc D for a multi-disc album under disc_folders', async () => {
      settings.music_library_layout = 'disc_folders';
      await expect(
        service.heldFile(
          { albumId: 3, discNumber: 2, position: 9, title: 'Enter Sandman' },
          'Music/Metallica/SM',
        ),
      ).resolves.toBe('Music/Metallica/SM/Disc 2/09 - Enter Sandman.FLAC');
    });
  });

  describe('placement', () => {
    it('gives the same prefix the held check uses, below the album folder', async () => {
      await expect(
        service.placement(
          { albumId: 3, discNumber: 2, position: 9, title: 'Enter Sandman' },
          'Music/Metallica/SM',
        ),
      ).resolves.toEqual({
        relativeStem: 'Music/Metallica/SM/2-09 Enter Sandman',
        heldPrefixes: ['2-09 '],
        directory: 'Music/Metallica/SM',
      });
    });
  });

  // Spec 169, REQ-6
  describe('placement with a hand title', () => {
    it('names the file by the hand title and keeps the numbering', async () => {
      await expect(
        service.placement(
          {
            albumId: 3,
            discNumber: 2,
            position: 9,
            title: 'Enter Sandman',
            titleOverride: 'Entra Arenero',
          },
          'Music/Metallica/SM',
        ),
      ).resolves.toMatchObject({
        relativeStem: 'Music/Metallica/SM/2-09 Entra Arenero',
        heldPrefixes: ['2-09 '],
      });
    });
  });

  // Spec 171, REQ-2 REQ-3 REQ-13 AC-3: a wrong target either splits an artist into two
  // folders that differ by case or moves an album to the wrong place, silently.
  describe('movedFolder', () => {
    const album = (over: Partial<Album>) => {
      Object.assign(albums[0], {
        artist: { name: 'Daft Punk', mbid: 'daft-punk' },
        ...over,
      });
      return albums[0].id;
    };

    it('moves a compilation out of the compilations folder to the artist', async () => {
      const id = album({
        libraryFolder: 'Music/Recopilaciones/Discovery',
      });

      await expect(service.movedFolder(id, false)).resolves.toEqual({
        from: 'Music/Recopilaciones/Discovery',
        to: 'Music/Daft Punk/Discovery',
        musicRelative: 'Music',
      });
    });

    it('moves an artist album into the compilations folder', async () => {
      const id = album({ libraryFolder: 'Music/Daft Punk/Discovery' });

      await expect(service.movedFolder(id, true)).resolves.toEqual({
        from: 'Music/Daft Punk/Discovery',
        to: 'Music/Recopilaciones/Discovery',
        musicRelative: 'Music',
      });
    });

    it.each([
      'Discovery',
      'Discovery (2001)',
      'Discovery (2001) - extra',
    ])('keeps the stored last segment %s whatever the layout', async (last) => {
      for (const layout of ['perceptor', 'album_year', 'disc_folders']) {
        settings.music_library_layout = layout;
        const id = album({ libraryFolder: `Music/Recopilaciones/${last}` });

        const moved = await service.movedFolder(id, false);

        expect(moved?.to).toBe(`Music/Daft Punk/${last}`);
      }
    });

    it('reuses an existing artist folder whatever its case', async () => {
      const id = album({
        libraryFolder: 'Music/Recopilaciones/Discovery',
        artist: { name: 'DAFT PUNK', mbid: 'daft-punk' },
      });

      const moved = await service.movedFolder(id, false);

      expect(moved?.to).toBe('Music/Daft Punk/Discovery');
    });

    it('uses the artist name as written when no folder exists yet', async () => {
      const id = album({
        libraryFolder: 'Music/Recopilaciones/Discovery',
        artist: { name: 'Brand New Band', mbid: 'bnb' },
      });

      const moved = await service.movedFolder(id, false);

      expect(moved?.to).toBe('Music/Brand New Band/Discovery');
    });

    it('answers the same folder when the parent already matches', async () => {
      const id = album({ libraryFolder: 'Music/daft punk/Discovery' });

      const moved = await service.movedFolder(id, false);

      expect(moved?.to).toBe('Music/Daft Punk/Discovery');
      const same = await service.movedFolder(
        album({ libraryFolder: 'Music/Daft Punk/Discovery' }),
        false,
      );
      expect(same?.to).toBe(same?.from);
    });

    it('takes the music folder from the stored path, not from path_music', async () => {
      settings.path_music = 'Elsewhere';
      const id = album({ libraryFolder: 'Old Music/Recopilaciones/Discovery' });

      await expect(service.movedFolder(id, false)).resolves.toMatchObject({
        to: 'Old Music/Daft Punk/Discovery',
        musicRelative: 'Old Music',
      });
    });

    it('does not move a folder with fewer than three segments', async () => {
      const id = album({ libraryFolder: 'Discovery' });

      const moved = await service.movedFolder(id, true);

      expect(moved?.to).toBe(moved?.from);
    });

    it('answers null for an album with no library folder', async () => {
      await expect(service.movedFolder(1, true)).resolves.toBeNull();
    });
  });

  describe('hostPath', () => {
    it('maps a stored library path to the host side', async () => {
      await expect(
        service.hostPath('Music/Daft Punk/Discovery/07 Superheroes (Live).mp3'),
      ).resolves.toBe(
        '/host/library/Music/Daft Punk/Discovery/07 Superheroes (Live).mp3',
      );
    });

    it('answers null for a path that leaves the root', async () => {
      await expect(
        service.hostPath('Music/Escape/03 Stolen.mp3'),
      ).resolves.toBeNull();
      await expect(
        service.hostPath('../outside/03 Stolen.mp3'),
      ).resolves.toBeNull();
      await expect(service.hostPath(null)).resolves.toBeNull();
    });
  });
});
