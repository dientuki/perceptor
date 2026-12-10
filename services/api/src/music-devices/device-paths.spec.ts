import { devicePathFor, playlistFileNames } from './device-paths';

// This suite exists because a device path is trusted as the phone's tree: a wrong prefix cut
// files the same music twice or flattens it, a path with ".." makes the whole rebuild refuse,
// and a playlist name that collides or is too long to write overwrites another list or fails the
// rebuild for a reason nobody can see in the playlist's own name (Spec 156, REQ-6 REQ-8).
describe('devicePathFor', () => {
  it('keeps the library tree under the current path_music', () => {
    expect(devicePathFor('Music/Band/Album/01 Song.flac', 'Music')).toBe(
      'Band/Album/01 Song.flac',
    );
    expect(
      devicePathFor('Media/Music/Band/Album/01 Song.flac', 'Media/Music/'),
    ).toBe('Band/Album/01 Song.flac');
  });

  it('keeps the artist and album tree of a file filed under an earlier path_music', () => {
    expect(devicePathFor('Music/Band/Album/01 Song.flac', 'Songs')).toBe(
      'Band/Album/01 Song.flac',
    );
    expect(devicePathFor('Musical/Band/Album/01 Song.flac', 'Music')).toBe(
      'Band/Album/01 Song.flac',
    );
  });

  it('answers nothing for a path that could leave the device folder', () => {
    expect(devicePathFor('Music/../Movies/film.mkv', 'Music')).toBeNull();
    expect(devicePathFor('../Band/song.flac', 'Music')).toBeNull();
    expect(devicePathFor('/Music/Band/song.flac', 'Music')).toBeNull();
    expect(devicePathFor('song.flac', 'Music')).toBeNull();
  });
});

describe('playlistFileNames', () => {
  it('applies the music filing name rule', () => {
    expect(playlistFileNames(['AC/DC: #1 hits', '../..', ''])).toEqual([
      'ACDC 1 hits.m3u8',
      '_.m3u8',
      '_ (2).m3u8',
    ]);
  });

  it('numbers names that collide, including with a name already carrying the number', () => {
    expect(playlistFileNames(['Mix', 'Mix (2)', 'MIX', 'Mi:x'])).toEqual([
      'Mix.m3u8',
      'Mix (2).m3u8',
      'MIX (3).m3u8',
      'Mix (4).m3u8',
    ]);
  });

  it('leaves room for the scratch name the playlist is written under', () => {
    const names = playlistFileNames(['ñ'.repeat(512), 'ñ'.repeat(512)]);

    expect(new Set(names).size).toBe(2);
    for (const name of names) {
      expect(
        Buffer.byteLength(`${name}.perceptor-part`, 'utf8'),
      ).toBeLessThanOrEqual(255);
    }
  });
});
