import { Injectable } from '@nestjs/common';
import { readFile, stat } from 'node:fs/promises';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { StagingDirectory } from '@/media-roots/staging-directory';
import { decodeSidecar } from '@/subtitle-embed/sidecar-text';

const STAGING_DIR = '.perceptor/subtitle-translation';

export type TranslationFile = 'upload.srt' | 'source.srt' | 'output.srt';

// Spec 105, REQ-11
@Injectable()
export class SubtitleTranslationStaging {
  private readonly directory: StagingDirectory;

  constructor(private readonly mediaRoots: MediaRootsService) {
    this.directory = new StagingDirectory(
      mediaRoots,
      STAGING_DIR,
      SubtitleTranslationStaging.name,
    );
  }

  path(id: number, file: TranslationFile): Promise<string> {
    return this.mediaRoots.resolveFromRoot(
      'downloads',
      `${STAGING_DIR}/${id}/${file}`,
    );
  }

  write(id: number, file: TranslationFile, bytes: Buffer): Promise<string> {
    return this.directory.write(id, file, bytes);
  }

  async read(id: number, file: TranslationFile): Promise<string> {
    return decodeSidecar(await readFile(await this.path(id, file)));
  }

  async modifiedAt(id: number, file: TranslationFile): Promise<number | null> {
    try {
      return (await stat(await this.path(id, file))).mtimeMs;
    } catch {
      return null;
    }
  }

  remove(id: number): Promise<void> {
    return this.directory.removeDir(id);
  }

  sweep(keep: (id: number) => Promise<boolean>): Promise<void> {
    return this.directory.sweep(keep);
  }
}
