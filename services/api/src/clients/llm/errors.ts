import { ERROR_KEYS, ErrorKey } from '@/i18n/error-keys';

// Spec 105, REQ-9
export class LlmError extends Error {
  readonly retryable: boolean;

  constructor(readonly key: ErrorKey) {
    super(key);
    this.name = 'LlmError';
    this.retryable =
      key === ERROR_KEYS.SUBTITLE_TRANSLATION_PROVIDER_UNAVAILABLE;
  }
}
