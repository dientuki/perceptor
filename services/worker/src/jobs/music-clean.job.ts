import type { Job } from 'bullmq';
import * as fs from 'node:fs/promises';
import type { MusicCleanJob } from '../queue/types';
import {
  musicCleanItem,
  musicCleanItemFinished,
  musicCleanItemStarted,
} from '../api/music-clean-reports';
import type { MusicCleanItemDetails, MusicCleanOutcome } from '../api/music-clean-reports';
import { checkCleanTarget } from '../music/clean-target';
import { sendOrStop } from './send-or-stop';
import { ERROR_MUSIC_CLEAN_FAILED, ERROR_MUSIC_CLEAN_REFUSED } from '../i18n/error-keys';

const LOG = '[music-clean]';

interface CleanResult {
  outcome: MusicCleanOutcome;
  reasonKey: string | null;
}

const missing: CleanResult = { outcome: 'MISSING', reasonKey: null };

// Spec 146, REQ-3 REQ-6 NFR-1 NFR-3
async function clean(id: number, details: MusicCleanItemDetails): Promise<CleanResult> {
  const { outputRoot, albumFolder, relativePath } = details;
  const target = await checkCleanTarget(outputRoot, albumFolder, relativePath);

  if (target.status === 'missing') return missing;
  if (target.status === 'refused') {
    console.error(
      `${LOG} ${id}: refusing ${relativePath} (album ${albumFolder}, outputRoot ${outputRoot})`,
    );
    return { outcome: 'REFUSED', reasonKey: ERROR_MUSIC_CLEAN_REFUSED };
  }

  try {
    await fs.unlink(target.path);
    return { outcome: 'DELETED', reasonKey: null };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return missing;
    console.error(`${LOG} ${id}: could not delete ${target.path}: ${code}`);
    return { outcome: 'FAILED', reasonKey: ERROR_MUSIC_CLEAN_FAILED };
  }
}

// Spec 146, NFR-1 NFR-2
export async function handleMusicClean(job: Job<MusicCleanJob>): Promise<void> {
  const id = job.data?.cleanItemId;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    console.error(`${LOG} malformed payload, discarding: ${JSON.stringify(job.data)}`);
    return;
  }

  let details: MusicCleanItemDetails | undefined;
  const claimed = await sendOrStop(LOG, id, async () => {
    details = await musicCleanItem(id);
    await musicCleanItemStarted(id);
  });
  if (!claimed || !details) return;

  const { outcome, reasonKey } = await clean(id, details);
  if (await sendOrStop(LOG, id, () => musicCleanItemFinished(id, outcome, reasonKey))) {
    console.log(`${LOG} ${id}: ${outcome} ${details.relativePath}`);
  }
}
