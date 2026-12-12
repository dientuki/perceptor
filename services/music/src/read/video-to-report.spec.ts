// Defends against: a chapter list derived from the description would make api skip its tested
// tracklist parser and claim CHAPTERS silently; a live stream read as a finished video would be
// downloaded as an endless file.
import { describe, expect, it } from 'vitest';
import { toVideoReport, type VideoReadResult } from './video-to-report';

const BASE: VideoReadResult = {
  youtubeVideoId: 'abc',
  title: 'Album (Full Album)',
  channelName: 'Chan',
  durationSeconds: 4234,
  isLive: false,
  isUpcoming: false,
  chapters: [],
  description: 'Tracklist:\n01. A 0:00\n02. B 3:51',
};

describe('toVideoReport', () => {
  it('keeps YouTube chapters in milliseconds, in order', () => {
    const report = toVideoReport({
      ...BASE,
      chapters: [
        { title: 'B', startMs: 231000 },
        { title: ' A ', startMs: 0 },
      ],
    });
    expect(report.chapters).toEqual([
      { title: 'A', startMs: 0 },
      { title: 'B', startMs: 231000 },
    ]);
    expect(report.durationMs).toBe(4234000);
  });

  it('reports no chapters as an empty list even when the description holds a tracklist', () => {
    const report = toVideoReport(BASE);
    expect(report.chapters).toEqual([]);
    expect(report.description).toContain('01. A 0:00');
  });

  it('reads a live stream and an upcoming premiere as live', () => {
    expect(toVideoReport({ ...BASE, isLive: true }).isLive).toBe(true);
    expect(toVideoReport({ ...BASE, isUpcoming: true, durationSeconds: 0 }).isLive).toBe(true);
    expect(toVideoReport(BASE).isLive).toBe(false);
  });

  it('truncates the description at 20,000 characters', () => {
    expect(toVideoReport({ ...BASE, description: 'x'.repeat(25000) }).description).toHaveLength(20000);
    expect(toVideoReport({ ...BASE, description: null }).description).toBe('');
  });

  it('sends a missing channel as null and a missing duration as 0', () => {
    const report = toVideoReport({ ...BASE, channelName: '  ', durationSeconds: null });
    expect(report.channelName).toBeNull();
    expect(report.durationMs).toBe(0);
  });
});
