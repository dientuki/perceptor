import type { Job } from 'bullmq';
import { rename } from 'node:fs/promises';
import type { MusicAlbumRenameJob } from '../queue/types';
import { musicAlbumRename, musicAlbumRenamed } from '../api/music-album-rename-reports';
import type {
  MusicAlbumRenameDetails,
  MusicAlbumRenameOutcome,
} from '../api/music-album-rename-reports';
import { checkRenameTarget } from '../music/rename-target';
import { sendOrStop } from './send-or-stop';
import { ERROR_MUSIC_RENAME_FAILED, ERROR_MUSIC_RENAME_REFUSED } from '../i18n/error-keys';

const LOG = '[music-album-rename]';

interface RenameResult {
  outcome: MusicAlbumRenameOutcome;
  reasonKey: string | null;
}

const renamed: RenameResult = { outcome: 'RENAMED', reasonKey: null };

// Spec 144, REQ-19 NFR-8
async function renameAlbum(id: number, details: MusicAlbumRenameDetails): Promise<RenameResult> {
  const { outputRoot, fromRelative, toRelative } = details;
  const target = await checkRenameTarget(outputRoot, fromRelative, toRelative);

  if (target.status === 'done') {
    console.log(`${LOG} ${id}: ${fromRelative} is gone and ${toRelative} exists, already renamed`);
    return renamed;
  }
  if (target.status === 'refused') {
    console.error(
      `${LOG} ${id}: refusing ${fromRelative} -> ${toRelative} (outputRoot ${outputRoot})`,
    );
    return { outcome: 'FAILED', reasonKey: ERROR_MUSIC_RENAME_REFUSED };
  }

  try {
    await rename(target.from, target.to);
    return renamed;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    console.error(`${LOG} ${id}: could not rename ${target.from} -> ${target.to}: ${code}`);
    return { outcome: 'FAILED', reasonKey: ERROR_MUSIC_RENAME_FAILED };
  }
}

// Spec 144, REQ-19 NFR-3
export async function handleMusicAlbumRename(job: Job<MusicAlbumRenameJob>): Promise<void> {
  const id = job.data?.retagId;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    console.error(`${LOG} malformed payload, discarding: ${JSON.stringify(job.data)}`);
    return;
  }

  let details: MusicAlbumRenameDetails | undefined;
  const claimed = await sendOrStop(LOG, id, async () => {
    details = await musicAlbumRename(id);
  });
  if (!claimed || !details) return;

  const { outcome, reasonKey } = await renameAlbum(id, details);
  if (await sendOrStop(LOG, id, () => musicAlbumRenamed(id, outcome, reasonKey))) {
    console.log(`${LOG} ${id}: ${outcome} ${details.fromRelative} -> ${details.toRelative}`);
  }
}
