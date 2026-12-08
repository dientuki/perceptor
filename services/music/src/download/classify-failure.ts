import {
  ERROR_MUSIC_AGE_RESTRICTED,
  ERROR_MUSIC_DOWNLOAD_FAILED,
  ERROR_MUSIC_VIDEO_UNAVAILABLE,
  ERROR_MUSIC_YOUTUBE_BLOCKED,
} from '../i18n/error-keys';

export type FailureKind = 'blocked' | 'age_restricted' | 'video_unavailable' | 'download_failed';

export type ClassifiedFailure = {
  kind: FailureKind;
  errorKey: string;
  retryable: boolean;
};

const APOSTROPHE = "['’]";

const BLOCKED = [
  new RegExp(`sign in to confirm you${APOSTROPHE}?re not a bot`, 'i'),
  /requiring a captcha challenge/i,
  new RegExp(`this content isn${APOSTROPHE}t available, try again later`, 'i'),
  /rate-limited by youtube/i,
  /your ip is likely being blocked/i,
  /http error 429/i,
  /too many requests/i,
];

// Spec 139, REQ-7
const AGE_RESTRICTED = [/sign in to confirm your age/i, /age[- ]restricted/i];

const UNAVAILABLE = [
  /video unavailable/i,
  /private video/i,
  /this video is private/i,
  /video has been removed/i,
  /no longer available/i,
  /account associated with this video has been terminated/i,
  /copyright (claim|grounds)/i,
  /not made this video available in your country/i,
  /members[- ]only/i,
  /available to this channel's members/i,
  /this live event will begin/i,
  /premieres in/i,
  /incomplete youtube id/i,
  /is not a valid url/i,
];

// Spec 126, REQ-13 AC-9
export function classifyFailure(stderr: string): ClassifiedFailure {
  if (BLOCKED.some((pattern) => pattern.test(stderr))) {
    return { kind: 'blocked', errorKey: ERROR_MUSIC_YOUTUBE_BLOCKED, retryable: true };
  }
  if (AGE_RESTRICTED.some((pattern) => pattern.test(stderr))) {
    return { kind: 'age_restricted', errorKey: ERROR_MUSIC_AGE_RESTRICTED, retryable: true };
  }
  if (UNAVAILABLE.some((pattern) => pattern.test(stderr))) {
    return { kind: 'video_unavailable', errorKey: ERROR_MUSIC_VIDEO_UNAVAILABLE, retryable: false };
  }
  return { kind: 'download_failed', errorKey: ERROR_MUSIC_DOWNLOAD_FAILED, retryable: true };
}

// Spec 126, REQ-13
export function isBlockedRequestError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return classifyFailure(message).kind === 'blocked' || /\b429\b/.test(message);
}
