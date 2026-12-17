import { Injectable, Logger } from '@nestjs/common';
import { lstat, readdir } from 'node:fs/promises';
import { posix } from 'node:path';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { effectiveAlbumTitle } from '@/music/album-title';
import {
  effectiveArtistName,
  effectiveTrackTitle,
} from '@/music/readable-names';
import { PrismaService } from '@/prisma/prisma.service';
import { SettingsService } from '@/settings/settings.service';
import { MUSIC_LIBRARY_LAYOUTS } from '@/settings/settings.catalog';
import {
  albumFolder,
  albumParentSegment,
  heldPrefixes,
  MusicLibraryLayout,
  padWidthFor,
  trackStem,
  TrackNumberInput,
} from './library-path';

const LIBRARY = 'library';
const DEFAULT_PATH_MUSIC = 'Music';
const DEFAULT_LAYOUT: MusicLibraryLayout = 'perceptor';
const DEFAULT_COMPILATIONS_FOLDER = 'Recopilaciones';
const AUDIO_EXTENSIONS = ['.mp3', '.opus', '.ogg', '.m4a', '.flac'];

export type LibraryTrack = {
  albumId: number;
  discNumber: number;
  position: number;
  title: string;
  titleOverride?: string | null;
};

export type TrackPlacement = {
  relativeStem: string;
  heldPrefixes: string[];
  directory: string;
};

function foldCase(name: string): string {
  return name.normalize('NFC').toLocaleLowerCase('und');
}

function yearOf(date: string | null): number | null {
  const match = date ? /^(\d{4})/.exec(date) : null;
  return match ? Number(match[1]) : null;
}

function segmentsOf(relPath: string): string[] {
  return relPath
    .split(/[\\/]+/)
    .filter((segment) => segment !== '' && segment !== '.');
}

function isLayout(value: string | undefined): value is MusicLibraryLayout {
  return (MUSIC_LIBRARY_LAYOUTS as readonly string[]).includes(value ?? '');
}

// Spec 128, REQ-6 REQ-10 REQ-13 NFR-7
@Injectable()
export class MusicLibraryPathsService {
  private readonly logger = new Logger(MusicLibraryPathsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly roots: MediaRootsService,
  ) {}

  // Spec 128, REQ-6 NFR-7
  async folderFor(albumId: number): Promise<string> {
    const album = await this.prisma.musicAlbum.findUniqueOrThrow({
      where: { id: albumId },
      select: {
        libraryFolder: true,
        title: true,
        titleOverride: true,
        firstReleaseDate: true,
        compilation: true,
        artist: { select: { name: true, nameOverride: true } },
      },
    });
    if (album.libraryFolder !== null) return album.libraryFolder;

    const map = await this.settings.getMap();
    const computed = albumFolder({
      layout: this.layoutFrom(map),
      // Spec 169, REQ-9
      artistName: effectiveArtistName(album.artist),
      compilation: album.compilation,
      // Spec 144, REQ-17 AC-20
      albumTitle: effectiveAlbumTitle(album),
      year: yearOf(album.firstReleaseDate),
      compilationsFolder:
        map.music_compilations_folder || DEFAULT_COMPILATIONS_FOLDER,
    });
    const base = segmentsOf(map.path_music ?? DEFAULT_PATH_MUSIC).join('/');
    const folder = await this.reuseExisting(base, segmentsOf(computed));
    await this.roots.resolveFromRoot(LIBRARY, folder);
    return folder;
  }

  // Spec 144, REQ-19
  async renamedFolder(
    albumId: number,
    title: string,
  ): Promise<{ from: string; to: string } | null> {
    const album = await this.prisma.musicAlbum.findUniqueOrThrow({
      where: { id: albumId },
      select: {
        libraryFolder: true,
        firstReleaseDate: true,
        compilation: true,
        artist: { select: { name: true, nameOverride: true } },
      },
    });
    if (album.libraryFolder === null) return null;

    const from = posix.normalize(album.libraryFolder);
    const map = await this.settings.getMap();
    const computed = albumFolder({
      layout: this.layoutFrom(map),
      // Spec 169, REQ-9
      artistName: effectiveArtistName(album.artist),
      compilation: album.compilation,
      albumTitle: title,
      year: yearOf(album.firstReleaseDate),
      compilationsFolder:
        map.music_compilations_folder || DEFAULT_COMPILATIONS_FOLDER,
    });
    const to = posix.join(posix.dirname(from), posix.basename(computed));
    return to === from ? null : { from, to };
  }

  // Spec 171, REQ-2 REQ-3 REQ-13
  async movedFolder(
    albumId: number,
    compilation: boolean,
  ): Promise<{ from: string; to: string; musicRelative: string } | null> {
    const album = await this.prisma.musicAlbum.findUniqueOrThrow({
      where: { id: albumId },
      select: {
        libraryFolder: true,
        artist: { select: { name: true, nameOverride: true } },
      },
    });
    if (album.libraryFolder === null) return null;

    const from = posix.normalize(album.libraryFolder);
    const musicRelative = posix.dirname(posix.dirname(from));
    if (segmentsOf(from).length < 3) {
      this.logger.warn(
        `album ${albumId}: library folder "${from}" has no music/parent/album shape, not moved`,
      );
      return { from, to: from, musicRelative };
    }
    const map = await this.settings.getMap();
    const parent = albumParentSegment({
      compilation,
      // Spec 169, REQ-9
      artistName: effectiveArtistName(album.artist),
      compilationsFolder:
        map.music_compilations_folder || DEFAULT_COMPILATIONS_FOLDER,
    });
    const to = await this.reuseExisting(musicRelative, [parent]).then(
      (folder) => posix.join(folder, posix.basename(from)),
    );
    return { from, to, musicRelative };
  }

  // Spec 144, REQ-19 NFR-8
  async targetTaken(to: string, from: string): Promise<boolean> {
    const target = await this.statOrNull(
      await this.roots.resolveFromRoot(LIBRARY, to),
    );
    if (target === null) return false;
    const source = await this.statOrNull(
      await this.roots.resolveFromRoot(LIBRARY, from),
    );
    return !(
      source !== null &&
      source.dev === target.dev &&
      source.ino === target.ino
    );
  }

  // Spec 128, REQ-6
  async fixFolder(albumId: number, folder: string): Promise<string> {
    await this.prisma.musicAlbum.updateMany({
      where: { id: albumId, libraryFolder: null },
      data: { libraryFolder: folder },
    });
    const stored = await this.prisma.musicAlbum.findUniqueOrThrow({
      where: { id: albumId },
      select: { libraryFolder: true },
    });
    return stored.libraryFolder ?? folder;
  }

  // Spec 128, REQ-3 REQ-10
  async placement(
    track: LibraryTrack,
    folder: string,
  ): Promise<TrackPlacement> {
    const map = await this.settings.getMap();
    const numbering = await this.numbering(track, this.layoutFrom(map));
    const stem = trackStem({
      ...numbering,
      // Spec 169, REQ-6
      title: effectiveTrackTitle(track),
    });
    const relativeStem = posix.join(folder, stem);
    return {
      relativeStem,
      heldPrefixes: heldPrefixes(numbering),
      directory: posix.dirname(relativeStem),
    };
  }

  // Spec 128, REQ-10
  async heldFile(track: LibraryTrack, folder: string): Promise<string | null> {
    const { directory, heldPrefixes: prefixes } = await this.placement(
      track,
      folder,
    );
    const absolute = await this.roots.resolveFromRoot(LIBRARY, directory);
    const entries = await this.listOrNull(absolute);
    if (entries === null) return null;

    const folded = prefixes.map(foldCase);
    const held = entries
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort()
      .find((name) => {
        const lower = foldCase(name);
        return (
          AUDIO_EXTENSIONS.includes(posix.extname(lower)) &&
          folded.some((prefix) => lower.startsWith(prefix))
        );
      });
    return held === undefined ? null : posix.join(directory, held);
  }

  // Spec 128, REQ-13
  async hostPath(filePath: string | null): Promise<string | null> {
    if (!filePath) return null;
    try {
      const absolute = await this.roots.resolveFromRoot(LIBRARY, filePath);
      return this.roots.containerToHostPath(LIBRARY, absolute);
    } catch {
      return null;
    }
  }

  private layoutFrom(map: Record<string, string>): MusicLibraryLayout {
    const value = map.music_library_layout;
    return isLayout(value) ? value : DEFAULT_LAYOUT;
  }

  private async numbering(
    track: LibraryTrack,
    layout: MusicLibraryLayout,
  ): Promise<TrackNumberInput> {
    const siblings = await this.prisma.musicTrack.findMany({
      where: { albumId: track.albumId },
      select: { discNumber: true },
    });
    const discs = new Set(siblings.map((row) => row.discNumber));
    discs.add(track.discNumber);
    const onDisc = siblings.filter(
      (row) => row.discNumber === track.discNumber,
    ).length;
    return {
      layout,
      multiDisc: discs.size > 1,
      disc: track.discNumber,
      position: track.position,
      padWidth: padWidthFor(Math.max(onDisc, track.position)),
    };
  }

  // Spec 128, REQ-6
  private async reuseExisting(
    base: string,
    computed: string[],
  ): Promise<string> {
    const resolved: string[] = [];
    let probing = true;
    for (const segment of computed) {
      let chosen = segment;
      if (probing) {
        const parent = posix.join(base || '.', ...resolved);
        const entries = await this.listOrNull(
          await this.roots.resolveFromRoot(LIBRARY, parent),
        );
        const wanted = foldCase(segment);
        const match = entries
          ?.filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
          .sort()
          .find((name) => foldCase(name) === wanted);
        if (match !== undefined) chosen = match;
        else probing = false;
      }
      resolved.push(chosen);
    }
    return posix.join(base || '.', ...resolved);
  }

  private async statOrNull(absolute: string) {
    try {
      return await lstat(absolute);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return null;
      throw err;
    }
  }

  private async listOrNull(absolute: string) {
    try {
      return await readdir(absolute, { withFileTypes: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return null;
      throw err;
    }
  }
}
