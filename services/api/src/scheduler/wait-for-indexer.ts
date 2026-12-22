import { IndexerService } from '@/indexer/indexer.service';

export interface WaitForIndexerOptions {
  attempts?: number;
  intervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

// Spec 035, REQ-13
export async function waitForIndexer(
  indexer: Pick<IndexerService, 'status'>,
  {
    attempts = 11,
    intervalMs = 60_000,
    timeoutMs = 15_000,
    signal,
  }: WaitForIndexerOptions = {},
): Promise<boolean> {
  const startedAt = Date.now();

  for (let attempt = 0; attempt < attempts; attempt++) {
    const delay = startedAt + attempt * intervalMs - Date.now();
    if (delay > 0) await settleWithin(undefined, delay, signal);
    if (signal?.aborted) return false;

    const reachable = await settleWithin(
      indexer.status().then((status) => status.reachable),
      timeoutMs,
      signal,
    );
    if (signal?.aborted) return false;
    if (reachable) return true;
  }

  return false;
}

/** Resolves with `work`'s value, or `false` once `ms` pass, the signal aborts or `work` rejects. */
function settleWithin(
  work: Promise<boolean> | undefined,
  ms: number,
  signal?: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);

    const finish = (value: boolean) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(false), ms);
    signal?.addEventListener('abort', onAbort);
    work?.then(finish, () => finish(false));
  });
}
