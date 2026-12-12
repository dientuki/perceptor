// Defends against: An off-by-one here pairs a disc's tracks with the wrong videos, and api then
// deletes the disc's files and downloads the wrong songs again, with every status green: positions
// must follow the list order with unavailable items kept, and truncation must be exact.
import { describe, expect, it } from 'vitest';
import { toReport, type PlaylistReadResult, type ReadItem } from './to-report';

function item(id: string | null, title: string, extra: Partial<ReadItem> = {}): ReadItem {
  return { videoId: id, title, musicArtists: [], channels: [], durationSeconds: null, ...extra };
}

function result(items: ReadItem[], extra: Partial<PlaylistReadResult> = {}): PlaylistReadResult {
  return {
    youtubePlaylistId: 'PL1',
    title: 'List',
    ownerName: null,
    coverUrl: null,
    albumTitle: null,
    albumArtist: null,
    albumPage: false,
    items,
    hasMore: false,
    ...extra,
  };
}

describe('toReport', () => {
  it('numbers entries from 1 in list order and keeps an unavailable item in its place', () => {
    const report = toReport(result([item('a', 'One'), item(null, 'Gone'), item('c', 'Three')]), 100);
    expect(report.entries.map((e) => [e.position, e.videoId, e.title])).toEqual([
      [1, 'a', 'One'],
      [2, '', 'Gone'],
      [3, 'c', 'Three'],
    ]);
    expect(report.truncated).toBe(false);
  });

  it('cuts at maxEntries and says so when more exist', () => {
    const report = toReport(result([item('a', 'A'), item('b', 'B'), item('c', 'C')]), 2);
    expect(report.entries.map((e) => e.position)).toEqual([1, 2]);
    expect(report.truncated).toBe(true);
  });

  it('is not truncated when the list has exactly maxEntries', () => {
    const report = toReport(result([item('a', 'A'), item('b', 'B')]), 2);
    expect(report.entries).toHaveLength(2);
    expect(report.truncated).toBe(false);
  });

  it('is truncated when a continuation was left unread', () => {
    expect(toReport(result([item('a', 'A')], { hasMore: true }), 1).truncated).toBe(true);
  });

  it('marks an item with music artists as a music artist and one with only a channel as not', () => {
    const report = toReport(
      result([
        item('a', 'Song', { musicArtists: ['Radiohead', 'Guest'] }),
        item('b', 'Video', { channels: ['Some Channel'] }),
      ]),
      10,
    );
    expect(report.entries[0]).toMatchObject({ artistLine: 'Radiohead, Guest', artistIsMusicArtist: true });
    expect(report.entries[1]).toMatchObject({ artistLine: 'Some Channel', artistIsMusicArtist: false });
  });

  it('gives an album page item the album artist, and converts seconds to milliseconds', () => {
    const report = toReport(
      result([item('a', 'Airbag', { durationSeconds: 288 })], { albumPage: true, albumArtist: 'Radiohead', albumTitle: 'OK Computer' }),
      10,
    );
    expect(report.entries[0]).toMatchObject({ artistLine: 'Radiohead', artistIsMusicArtist: true, durationMs: 288000 });
    expect(report.albumTitle).toBe('OK Computer');
    expect(report.albumArtist).toBe('Radiohead');
  });

  it('leaves the album fields out of a plain playlist', () => {
    const report = toReport(result([item('a', 'A')]), 10);
    expect('albumTitle' in report).toBe(false);
    expect('albumArtist' in report).toBe(false);
  });
});
