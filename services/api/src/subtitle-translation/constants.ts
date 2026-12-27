// Spec 105, REQ-8
export const MAX_TEXTS = 30;
export const MAX_LINE_CHARS = 43;
export const CONTEXT_TOKENS = 8192;

// Spec 105, REQ-4 REQ-9
export const CALL_TIMEOUT_MS = 15 * 60_000;
export const TEST_TIMEOUT_MS = 3 * 60_000;
export const CALL_RETRIES = 3;
export const RETRY_BACKOFF_MS = 10_000;

// Spec 105, REQ-13
export const EMBED_RETRY_MS = 60_000;
export const EMBED_WAIT_MS = 30 * 60_000;

// Spec 105, REQ-10
export const NON_TERMINAL_TRANSLATION_STATUSES = [
  'WAITING_EMBED',
  'QUEUED',
  'EXTRACTING',
  'TRANSLATING',
  'EMBEDDING',
] as const;
export const ACTIVE_TRANSLATION_STATUSES = [
  'EXTRACTING',
  'TRANSLATING',
] as const;
