import { isBlockedRequestError } from '../download/classify-failure';
import {
  ERROR_MUSIC_PLAYLIST_NOT_FOUND,
  ERROR_MUSIC_PLAYLIST_UNAVAILABLE,
  ERROR_MUSIC_VIDEO_UNAVAILABLE,
  ERROR_MUSIC_YOUTUBE_BLOCKED,
} from '../i18n/error-keys';

export type ReadFailureKind = 'blocked' | 'not_found' | 'unavailable' | 'video_unavailable';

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

const VIDEO_UNAVAILABLE = [
  /video (is |was )?(unavailable|private|not available|removed|deleted)/i,
  /private video/i,
  /video (has been|was) (removed|deleted|terminated)/i,
  /video (does not exist|not found)/i,
  /no longer available/i,
  /sign in to confirm your age/i,
  /age-restricted/i,
];

// Spec 162, REQ-3
export function classifyVideoReadFailure(error: unknown): ClassifiedReadFailure {
  if (isBlockedRequestError(error)) {
    return { kind: 'blocked', errorKey: ERROR_MUSIC_YOUTUBE_BLOCKED, retryable: true };
  }
  const message = error instanceof Error ? error.message : String(error);
  if (VIDEO_UNAVAILABLE.some((pattern) => pattern.test(message))) {
    return { kind: 'video_unavailable', errorKey: ERROR_MUSIC_VIDEO_UNAVAILABLE, retryable: false };
  }
  return { kind: 'unavailable', errorKey: ERROR_MUSIC_PLAYLIST_UNAVAILABLE, retryable: true };
}
