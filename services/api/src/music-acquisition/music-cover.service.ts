import { Injectable, Logger } from '@nestjs/common';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MusicFilesService } from './music-files.service';

// https://wiki.musicbrainz.org/Cover_Art_Archive/API
const COVER_ART_ARCHIVE = 'https://coverartarchive.org';
const STAGING_DIR = '.perceptor/music-cover';
const FETCH_TIMEOUT_MS = 10_000;
const MAX_BYTES = 5 * 1024 * 1024;

export type CoverAlbum = { id: number; mbid: string; editionMbid: string };

export function stagedCoverPath(albumId: number): string {
  return `${STAGING_DIR}/${albumId}.jpg`;
}

// Spec 128, REQ-9 NFR-3
@Injectable()
export class MusicCoverService {
  private readonly logger = new Logger(MusicCoverService.name);

  constructor(
    private readonly roots: MediaRootsService,
    private readonly files: MusicFilesService,
  ) {}

  // Spec 128, REQ-9 NFR-3
  async stage(album: CoverAlbum): Promise<string | null> {
    let target: string;
    try {
      target = await this.roots.resolveFromRoot('downloads', stagedCoverPath(album.id));
      if (await this.exists(target)) return target;
    } catch (err) {
      this.logger.warn(`album ${album.id}: cover not staged: ${reason(err)}`);
      return null;
    }

    const urls = [
      `${COVER_ART_ARCHIVE}/release/${album.editionMbid}/front-500`,
      `${COVER_ART_ARCHIVE}/release-group/${album.mbid}/front-500`,
    ];
    const misses: string[] = [];
    for (const url of urls) {
      try {
        const bytes = await this.fetchImage(url);
        await mkdir(dirname(target), { recursive: true });
        const part = `${target}.part`;
        await writeFile(part, bytes);
        await rename(part, target);
        return target;
      } catch (err) {
        misses.push(`${url}: ${reason(err)}`);
      }
    }
    this.logger.log(`album ${album.id}: no cover, filing without one (${misses.join('; ')})`);
    return null;
  }

  // Spec 128, NFR-3
  async drop(albumId: number): Promise<void> {
    try {
      await this.files.deleteFile(stagedCoverPath(albumId));
    } catch (err) {
      this.logger.error(`could not delete the staged cover of album ${albumId}: ${reason(err)}`);
    }
  }

  private async fetchImage(url: string): Promise<Buffer> {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`HTTP ${response.status}`);
    }
    const type = response.headers.get('content-type') ?? '';
    if (!type.toLowerCase().startsWith('image/')) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`content type ${type || 'missing'}`);
    }
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared >= MAX_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`${declared} bytes`);
    }
    if (!response.body) throw new Error('empty body');

    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total >= MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`over ${MAX_BYTES} bytes`);
      }
      chunks.push(value);
    }
    if (total === 0) throw new Error('empty body');
    return Buffer.concat(chunks);
  }

  private async exists(path: string): Promise<boolean> {
    try {
      return (await stat(path)).size > 0;
    } catch {
      return false;
    }
  }
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
