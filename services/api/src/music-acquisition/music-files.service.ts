import { Injectable, Logger } from '@nestjs/common';
import { readdir, rm, stat } from 'node:fs/promises';
import { isAbsolute, join, normalize, sep } from 'node:path';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';

const DOWNLOADS = 'downloads';
const SCRATCH = /\.(part(-Frag\d+)?|ytdl)$/;

export function musicSourceFolder(albumId: number): string {
  return join('music', String(albumId));
}

// Spec 127, NFR-2 REQ-11; Spec 141, NFR-2
export function convertScratchPath(
  rootRelative: string,
  segment: number | null = null,
): string {
  const track =
    segment === null ? '' : `.track-${String(segment).padStart(2, '0')}`;
  return `${rootRelative}${track}.convert.part`;
}

// Spec 141, NFR-2
export function segmentNumber(row: {
  cueStartFrame?: number | null;
  // Spec 162, NFR-2
  segmentStartMs?: number | null;
  cueTrackNumber?: number | null;
}): number | null {
  return row.cueStartFrame == null && row.segmentStartMs == null
    ? null
    : (row.cueTrackNumber ?? null);
}

// Spec 126, NFR-6
@Injectable()
export class MusicFilesService {
  private readonly logger = new Logger(MusicFilesService.name);

  constructor(private readonly roots: MediaRootsService) {}

  sourceDir(downloadPath: string): Promise<string> {
    return this.roots.resolveFromRoot(DOWNLOADS, downloadPath);
  }

  // Spec 127, NFR-5
  containerPath(rootRelative: string): Promise<string> {
    return this.roots.resolveFromRoot(DOWNLOADS, rootRelative);
  }

  // Spec 126, NFR-6
  async resolveInSource(
    downloadPath: string,
    relativePath: string,
  ): Promise<string> {
    if (
      relativePath === '' ||
      relativePath.includes('\0') ||
      isAbsolute(relativePath)
    ) {
      throw i18nError.badRequest(ERROR_KEYS.MEDIA_ROOT_INVALID_PATH);
    }
    const folder = normalize(downloadPath);
    const rootRelative = normalize(join(folder, relativePath));
    if (!rootRelative.startsWith(folder + sep)) {
      throw i18nError.badRequest(ERROR_KEYS.MEDIA_ROOT_INVALID_PATH);
    }
    await this.roots.resolveFromRoot(DOWNLOADS, rootRelative);
    return rootRelative;
  }

  // Spec 132, REQ-5 T009
  async existsInSource(
    downloadPath: string,
    relativePath: string,
  ): Promise<boolean> {
    const rootRelative = await this.resolveInSource(downloadPath, relativePath);
    try {
      await stat(await this.containerPath(rootRelative));
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw err;
    }
  }

  async deleteFile(rootRelative: string): Promise<boolean> {
    const absolute = await this.confined(rootRelative);
    if (absolute === null) return false;
    await rm(absolute, { force: true });
    return true;
  }

  // Spec 127, NFR-2 REQ-11
  async deleteConvertScratch(
    rootRelative: string,
    segment: number | null = null,
  ): Promise<void> {
    try {
      await this.deleteFile(convertScratchPath(rootRelative, segment));
    } catch (err) {
      this.logger.error(
        `could not delete the conversion scratch of ${rootRelative}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  async deleteFolder(downloadPath: string): Promise<boolean> {
    const absolute = await this.confined(downloadPath);
    if (absolute === null) return false;
    await rm(absolute, { recursive: true, force: true });
    return true;
  }

  // Spec 126, NFR-3
  async clearScratch(downloadPath: string): Promise<number> {
    const dir = await this.confined(downloadPath);
    if (dir === null) return 0;
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return 0;
    }
    let removed = 0;
    for (const name of names.filter((entry) => SCRATCH.test(entry))) {
      const path = join(dir, name);
      if (!(await this.roots.isInsideRoot(DOWNLOADS, path))) continue;
      await rm(path, { force: true });
      removed += 1;
    }
    return removed;
  }

  private async confined(rootRelative: string): Promise<string | null> {
    let absolute: string;
    try {
      absolute = await this.roots.resolveFromRoot(DOWNLOADS, rootRelative);
    } catch (err) {
      this.logger.error(
        `refusing to touch ${rootRelative}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
    const root = await this.roots.resolveFromRoot(DOWNLOADS, '.');
    if (
      absolute === root ||
      !(await this.roots.isInsideRoot(DOWNLOADS, absolute))
    ) {
      this.logger.error(
        `refusing to touch ${rootRelative}: not strictly inside the downloads root`,
      );
      return null;
    }
    return absolute;
  }
}
