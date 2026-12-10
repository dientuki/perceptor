// Spec 126, NFR-1; Spec 149, REQ-7
export const YOUTUBE_REQUEST_GAP_MS = 5_000;

export type Pacer = {
  wait(signal?: AbortSignal): Promise<void>;
  done(): void;
  run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T>;
};

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function createPacer(gapMs: number, now: () => number = Date.now): Pacer {
  let lastEndedAt = Number.NEGATIVE_INFINITY;
  const pacer: Pacer = {
    async wait(signal) {
      const remaining = lastEndedAt + gapMs - now();
      if (remaining > 0) await sleep(remaining, signal);
    },
    done() {
      lastEndedAt = now();
    },
    async run(fn, signal) {
      await pacer.wait(signal);
      try {
        return await fn();
      } finally {
        pacer.done();
      }
    },
  };
  return pacer;
}

export const youtubePacer = createPacer(YOUTUBE_REQUEST_GAP_MS);
