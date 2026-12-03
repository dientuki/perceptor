// Registry mapping a running ProcessJob to the AbortController that can stop
// it, plus the error a cancelled encode rejects with. Deliberately NOT a
// KeyedError (src/i18n/keyed-error.ts): it must never become a user-facing
// translated error, never acquire an i18n key — its only job is to be
// recognised by jobs/encode.job.ts's catch and rethrown before any outcome is
// reported.

export class EncodeCancelledError extends Error {
  constructor(message = 'encode cancelled') {
    super(message);
    this.name = 'EncodeCancelledError';
  }
}

export type CancellationRegistry = {
  register(id: number): AbortSignal;
  cancel(id: number): boolean;
  release(id: number): void;
};

// Spec 127, T009
export function createCancellationRegistry(label: string): CancellationRegistry {
  const registry = new Map<number, AbortController>();

  return {
    // A driver reads this AbortSignal, never the AbortController — the job
    // handler is the only caller allowed to abort.
    register(id: number): AbortSignal {
      const existing = registry.get(id);
      if (existing) {
        console.log(`[${label}] ${id} was already registered, keeping the existing controller`);
        return existing.signal;
      }

      const controller = new AbortController();
      registry.set(id, controller);
      return controller.signal;
    },

    // Spec 047, NFR-1
    cancel(id: number): boolean {
      const controller = registry.get(id);
      if (!controller) {
        return false;
      }

      controller.abort();
      return true;
    },

    release(id: number): void {
      registry.delete(id);
    },
  };
}

const encodeRegistry = createCancellationRegistry('cancellation');

// Spec 127, T009
export const musicConvertCancellation = createCancellationRegistry('music-convert-cancellation');

export function registerEncode(processJobId: number): AbortSignal {
  return encodeRegistry.register(processJobId);
}

// Spec 047, NFR-1
export function cancelEncode(processJobId: number): boolean {
  return encodeRegistry.cancel(processJobId);
}

export function releaseEncode(processJobId: number): void {
  encodeRegistry.release(processJobId);
}
