import { isBlockedRequestError } from '../download/classify-failure';
import {
  ERROR_MUSIC_PLAYLIST_NOT_FOUND,
  ERROR_MUSIC_PLAYLIST_UNAVAILABLE,
  ERROR_MUSIC_YOUTUBE_BLOCKED,
} from '../i18n/error-keys';

export type ReadFailureKind = 'blocked' | 'not_found' | 'unavailable';

export type ClassifiedReadFailure = {
  kind: ReadFailureKind;
  errorKey: string;
  retryable: boolean;
};

export class PlaylistNotFoundError extends Error {
  constructor(reference: string) {
    super(`YouTube Music returned nothing for ${reference}`);
    this.name = 'PlaylistNotFoundError';
  }
}

const NOT_FOUND = [
  /no contents found in the response/i,
  /playlist (does not exist|is private|not found|was deleted)/i,
  /this playlist (is private|does not exist|is not available)/i,
  /\b404\b/,
];

// Spec 161, REQ-14
export function classifyReadFailure(error: unknown): ClassifiedReadFailure {
  if (isBlockedRequestError(error)) {
    return { kind: 'blocked', errorKey: ERROR_MUSIC_YOUTUBE_BLOCKED, retryable: true };
  }
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof PlaylistNotFoundError || NOT_FOUND.some((pattern) => pattern.test(message))) {
    return { kind: 'not_found', errorKey: ERROR_MUSIC_PLAYLIST_NOT_FOUND, retryable: false };
  }
  return { kind: 'unavailable', errorKey: ERROR_MUSIC_PLAYLIST_UNAVAILABLE, retryable: true };
}
