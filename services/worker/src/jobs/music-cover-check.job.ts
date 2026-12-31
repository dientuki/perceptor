import type { Job } from 'bullmq';
import { lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { MusicCoverCheckJob } from '../queue/types';
import { musicCoverCheckItem, musicCoverCheckItemFinished } from '../api/music-cover-check-reports';
import type { MusicCoverCheckItemDetails, MusicCoverCheckOutcome } from '../api/music-cover-check-reports';
import type { MusicFileCover } from '../api/music-file-cover';
import { isInsideRoot } from '../paths/is-inside-root';
import { readCoverFingerprint } from '../music/cover';
import { sendOrStop } from './send-or-stop';

const LOG = '[music-cover-check]';

interface CheckResult {
  outcome: MusicCoverCheckOutcome;
  cover: MusicFileCover | null;
}

const failed: CheckResult = { outcome: 'FAILED', cover: null };

// Spec 182, REQ-7 NFR-5
async function check(id: number, { outputRoot, relativePath }: MusicCoverCheckItemDetails): Promise<CheckResult> {
  try {
    const path = join(outputRoot, relativePath);
    if (!isInsideRoot(outputRoot, path) || resolve(path) === resolve(outputRoot)) {
      console.error(`${LOG} ${id}: refusing ${path} (outputRoot ${outputRoot})`);
      return failed;
    }
    if (!(await lstat(path)).isFile()) {
      console.error(`${LOG} ${id}: ${path} is not a regular file`);
      return failed;
    }
    const cover = await readCoverFingerprint(path, new AbortController().signal);
    return { outcome: 'READ', cover };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      console.warn(`${LOG} ${id}: ${relativePath} is missing`);
      return { outcome: 'MISSING', cover: null };
    }
    console.error(`${LOG} ${id}: cannot read the cover of ${relativePath} in ${outputRoot}:`, err);
    return failed;
  }
}

// Spec 182, REQ-7 NFR-4 NFR-5
export async function handleMusicCoverCheck(job: Job<MusicCoverCheckJob>): Promise<void> {
  const id = job.data?.checkItemId;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    console.error(`${LOG} malformed payload, discarding: ${JSON.stringify(job.data)}`);
    return;
  }

  let details: MusicCoverCheckItemDetails | undefined;
  const claimed = await sendOrStop(LOG, id, async () => {
    details = await musicCoverCheckItem(id);
  });
  if (!claimed || !details) return;

  const { outcome, cover } = await check(id, details);
  if (await sendOrStop(LOG, id, () => musicCoverCheckItemFinished(id, outcome, cover))) {
    console.log(`${LOG} ${id}: ${outcome} ${details.relativePath}`);
  }
}
