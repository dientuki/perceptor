// Defends against misreading why yt-dlp failed. A bot check, a 429 or an IP block read as an
// ordinary download_failed keeps the queue hitting YouTube one track at a time until the IP is
// blocked for good, and a "Video unavailable" read as retryable invites a Retry that can never
// succeed. An age gate read as unavailable stores a track that cookies from an adult account would
// download as a dead end with no Retry. All of them look like normal failures in every log. The stderr samples are yt-dlp's own wording
// (yt_dlp/extractor/youtube/_video.py).

import { describe, expect, it } from 'vitest';
import { classifyFailure } from './classify-failure';

const BLOCKED = [
  "ERROR: [youtube] fHiGbolFFGw: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies.",
  "ERROR: [youtube] fHiGbolFFGw: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.",
  'ERROR: [youtube] fHiGbolFFGw: Unable to download API page: HTTP Error 429: Too Many Requests (caused by <HTTPError 429: Too Many Requests>)',
  "ERROR: [youtube] fHiGbolFFGw: Video unavailable. This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour.",
  'ERROR: [youtube] fHiGbolFFGw: All player responses are invalid. Your IP is likely being blocked by Youtube',
  'ERROR: [youtube] fHiGbolFFGw: Please confirm. YouTube is requiring a captcha challenge before playback',
];

const UNAVAILABLE = [
  'ERROR: [youtube] fHiGbolFFGw: Video unavailable',
  'ERROR: [youtube] fHiGbolFFGw: Video unavailable. This video is no longer available because the YouTube account associated with this video has been terminated.',
  'ERROR: [youtube] fHiGbolFFGw: Private video. Sign in if you\'ve been granted access to this video.',
  'ERROR: [youtube] fHiGbolFFGw: Video unavailable. This video contains content from SME, who has blocked it on copyright grounds.',
  'ERROR: [youtube] fHiGbolFFGw: The uploader has not made this video available in your country',
  "ERROR: [youtube] fHiGbolFFGw: Join this channel to get access to members-only content like this video, and other exclusive perks.",
];

const AGE_RESTRICTED = [
  'ERROR: [youtube] fHiGbolFFGw: Sign in to confirm your age. This video may be inappropriate for some users.',
  'ERROR: [youtube] fHiGbolFFGw: This video is age-restricted and only available on YouTube.',
];

const OTHER = [
  'ERROR: unable to download video data: HTTP Error 403: Forbidden',
  'ERROR: [download] Got error: The read operation timed out',
  'ERROR: Requested format is not available. Use --list-formats for a list of available formats',
  'spawn /opt/yt-dlp/yt-dlp ENOENT',
  '',
];

describe('classifyFailure', () => {
  for (const stderr of BLOCKED) {
    it(`holds the queue on a block: ${stderr.slice(30, 90)}`, () => {
      const result = classifyFailure(stderr);
      expect(result.kind).toBe('blocked');
      expect(result.errorKey).toBe('error.music.youtube_blocked');
    });
  }

  for (const stderr of UNAVAILABLE) {
    it(`fails without retry on an unavailable video: ${stderr.slice(30, 90)}`, () => {
      expect(classifyFailure(stderr)).toEqual({
        kind: 'video_unavailable',
        errorKey: 'error.music.video_unavailable',
        retryable: false,
      });
    });
  }

  for (const stderr of AGE_RESTRICTED) {
    it(`fails as retryable on an age gate: ${stderr.slice(30, 90)}`, () => {
      expect(classifyFailure(stderr)).toEqual({
        kind: 'age_restricted',
        errorKey: 'error.music.age_restricted',
        retryable: true,
      });
    });
  }

  for (const stderr of OTHER) {
    it(`fails as retryable for anything else: ${stderr.slice(0, 60) || '(empty stderr)'}`, () => {
      expect(classifyFailure(stderr)).toEqual({
        kind: 'download_failed',
        errorKey: 'error.music.download_failed',
        retryable: true,
      });
    });
  }

  it('reads the rate-limit wording as a block even though it says Video unavailable', () => {
    expect(classifyFailure(BLOCKED[3]).kind).toBe('blocked');
  });

  it('keeps Video unavailable and Private video unretryable beside the age gate', () => {
    expect(classifyFailure(UNAVAILABLE[0])).toMatchObject({ kind: 'video_unavailable', retryable: false });
    expect(classifyFailure(UNAVAILABLE[2])).toMatchObject({ kind: 'video_unavailable', retryable: false });
  });
});
