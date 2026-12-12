// Defends against: A bot check read as unavailable leaves the queue unheld and keeps hitting
// YouTube until the IP is blocked; a private list read as unavailable invites retries that can
// never succeed.
import { describe, expect, it } from 'vitest';
import { classifyReadFailure, PlaylistNotFoundError } from './classify-read-failure';

describe('classifyReadFailure', () => {
  it('reads a bot check, a 429 and an IP block as blocked and retryable', () => {
    for (const message of ["Sign in to confirm you're not a bot", 'Request failed with status code 429', 'Your IP is likely being blocked']) {
      expect(classifyReadFailure(new Error(message))).toEqual({
        kind: 'blocked',
        errorKey: 'error.music.youtube_blocked',
        retryable: true,
      });
    }
  });

  it('reads a list YouTube has nothing for as playlist_not_found, not retryable', () => {
    const expected = { kind: 'not_found', errorKey: 'error.music.playlist_not_found', retryable: false };
    expect(classifyReadFailure(new PlaylistNotFoundError('PL1'))).toEqual(expected);
    expect(classifyReadFailure(new Error('No contents found in the response'))).toEqual(expected);
    expect(classifyReadFailure(new Error('This playlist is private'))).toEqual(expected);
  });

  it('reads anything else as playlist_unavailable, retryable', () => {
    expect(classifyReadFailure(new Error('socket hang up'))).toEqual({
      kind: 'unavailable',
      errorKey: 'error.music.playlist_unavailable',
      retryable: true,
    });
    expect(classifyReadFailure('boom').kind).toBe('unavailable');
  });

  it('checks the block first', () => {
    expect(classifyReadFailure(new Error('Too many requests, playlist not found')).kind).toBe('blocked');
  });
});
