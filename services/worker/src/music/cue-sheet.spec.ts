// Defends against a disc image reported as a single track: `api` refuses a file a `.cue`
// describes as more than one track, so a miscounted sheet, a latin1 sheet that fails to decode
// or a name that is not matched back to the listed file lets a 45-minute image through as one
// "track". Real `.cue` layouts as rippers write them (EAC single-file and per-track sheets).

import { describe, expect, it } from 'vitest';
import { cueFiles, cueImageTracks, cueTrackCount, decodeCueBytes, parseCueSheet } from './cue-sheet';

function counts(sheet: string): Map<string, number> {
  return new Map(
    [...parseCueSheet(sheet).files].map(([name, entries]) => [name, entries.filter((e) => e.audio).length]),
  );
}

function cueTrackCounts(cues: { relativePath: string; text: string }[], audio: string[]): Map<string, number | null> {
  return new Map([...cueFiles(cues, audio)].map(([path, file]) => [path, cueTrackCount(file)]));
}

function singleFileSheet(name: string, tracks: number): string {
  const lines = ['REM GENRE Metal', 'PERFORMER "Metallica"', 'TITLE "Metallica"', `FILE "${name}" WAVE`];
  for (let i = 1; i <= tracks; i += 1) {
    const n = String(i).padStart(2, '0');
    lines.push(`  TRACK ${n} AUDIO`, `    TITLE "Song ${n}"`, `    INDEX 01 ${n}:00:00`);
  }
  return lines.join('\r\n');
}

describe('parseCueSheet', () => {
  it('counts 12 tracks in a single-FILE sheet', () => {
    expect(counts(singleFileSheet('Metallica - Metallica.flac', 12))).toEqual(
      new Map([['Metallica - Metallica.flac', 12]]),
    );
  });

  it('counts one track per FILE in a per-track sheet, unquoted names included', () => {
    const sheet = [
      'FILE "01 - Enter Sandman.flac" WAVE',
      '  TRACK 01 AUDIO',
      '    INDEX 01 00:00:00',
      'FILE "02 - Sad but True.flac" WAVE',
      '  TRACK 02 AUDIO',
      '    INDEX 00 00:00:00',
      '    INDEX 01 00:00:32',
      'FILE 03.flac WAVE',
      '  TRACK 03 AUDIO',
    ].join('\n');
    expect(counts(sheet)).toEqual(
      new Map([
        ['01 - Enter Sandman.flac', 1],
        ['02 - Sad but True.flac', 1],
        ['03.flac', 1],
      ]),
    );
  });

  it('does not count data tracks and keeps only the base name of a FILE with a folder', () => {
    const sheet = ['FILE "CD1\\image.ape" WAVE', 'TRACK 01 AUDIO', 'TRACK 02 MODE1/2352', 'TRACK 03 AUDIO'].join('\n');
    expect(counts(sheet)).toEqual(new Map([['image.ape', 2]]));
  });
});

describe('decodeCueBytes', () => {
  it('decodes a latin1 (Windows-1252) sheet instead of failing', () => {
    const bytes = Buffer.from(singleFileSheet('Café Tacvba - Re.flac', 3), 'latin1');
    const text = decodeCueBytes(bytes);
    expect(counts(text)).toEqual(new Map([['Café Tacvba - Re.flac', 3]]));
  });

  it('decodes UTF-8 and drops a byte order mark', () => {
    const bytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(singleFileSheet('Mägo de Oz.flac', 2), 'utf8'),
    ]);
    const text = decodeCueBytes(bytes);
    expect(text.startsWith('REM')).toBe(true);
    expect(counts(text).get('Mägo de Oz.flac')).toBe(2);
  });
});

describe('cueTrackCounts', () => {
  it('maps a sheet to the listed file case-insensitively within its own folder', () => {
    const counts = cueTrackCounts(
      [{ relativePath: 'CD1/album.cue', text: singleFileSheet('ALBUM.FLAC', 12) }],
      ['CD1/album.flac', 'CD2/album.flac'],
    );
    expect(counts).toEqual(new Map([['CD1/album.flac', 12]]));
  });

  it('ignores a FILE naming a file the listing does not hold', () => {
    const counts = cueTrackCounts(
      [{ relativePath: 'album.cue', text: singleFileSheet('other.wav', 12) }],
      ['album.flac'],
    );
    expect(counts.size).toBe(0);
  });

  it('falls back to the .flac of the same stem for FILE "album.wav", and to no other extension', () => {
    const cue = [{ relativePath: 'album.cue', text: singleFileSheet('album.wav', 12) }];
    expect(cueTrackCounts(cue, ['Album.FLAC'])).toEqual(new Map([['Album.FLAC', 12]]));
    expect(cueTrackCounts(cue, ['album.ape']).size).toBe(0);
  });

  it('ignores a FILE pointing outside the cue folder', () => {
    for (const name of ['..\\album.flac', '../CD2/album.flac', '/music/album.flac', 'C:\\rips\\album.flac']) {
      const counts = cueTrackCounts([{ relativePath: 'CD1/a.cue', text: singleFileSheet(name, 3) }], ['CD1/album.flac']);
      expect(counts.size).toBe(0);
    }
  });

  it('gives each file of a per-track sheet a count of 1', () => {
    const sheet = ['FILE "01.flac" WAVE', 'TRACK 01 AUDIO', 'FILE "02.flac" WAVE', 'TRACK 02 AUDIO'].join('\n');
    expect(cueTrackCounts([{ relativePath: 'a.cue', text: sheet }], ['01.flac', '02.flac', 'cover.flac'])).toEqual(
      new Map([
        ['01.flac', 1],
        ['02.flac', 1],
      ]),
    );
  });
});

const SECOND = 75;

function sheet(lines: string[]): string {
  return ['FILE "album.wav" WAVE', ...lines].join('\n');
}

function tracksOf(text: string, durationMs: number | null = 600_000, path = 'album.flac') {
  return cueImageTracks(path, cueFiles([{ relativePath: 'album.cue', text }], [path]).get(path), durationMs);
}

describe('cueImageTracks', () => {
  it('cuts FILE "album.wav" beside album.flac at each INDEX 01, leaving the pregap and hidden audio out', () => {
    const text = [
      'REM DISCNUMBER 2',
      'TITLE "The Album"',
      sheet([
        '  TRACK 01 AUDIO',
        '    TITLE "One"',
        '    INDEX 00 00:00:00',
        '    INDEX 01 00:00:33',
        '  TRACK 02 AUDIO',
        '    TITLE "Two"',
        '    INDEX 00 03:58:00',
        '    INDEX 01 04:00:74',
        '  TRACK 03 AUDIO',
        '    INDEX 01 08:00:00',
      ]),
    ].join('\n');
    expect(tracksOf(text)).toEqual([
      { number: 1, title: 'One', discNumber: 2, startFrame: 33, endFrame: 240 * SECOND + 74, durationMs: 240547 },
      {
        number: 2,
        title: 'Two',
        discNumber: 2,
        startFrame: 240 * SECOND + 74,
        endFrame: 480 * SECOND,
        durationMs: 239013,
      },
      { number: 3, title: null, discNumber: 2, startFrame: 480 * SECOND, endFrame: null, durationMs: 120000 },
    ]);
  });

  it('ends the last audio track at a data track and never cuts the data track', () => {
    const text = sheet([
      'TRACK 01 AUDIO',
      'INDEX 01 00:00:00',
      'TRACK 02 AUDIO',
      'INDEX 01 01:00:00',
      'TRACK 03 MODE1/2352',
      'INDEX 01 02:00:00',
    ]);
    expect(tracksOf(text)?.map((t) => [t.number, t.endFrame])).toEqual([
      [1, 60 * SECOND],
      [2, 120 * SECOND],
    ]);
  });

  const two = (second: string[]) => sheet(['TRACK 01 AUDIO', 'INDEX 01 01:00:00', ...second]);

  it.each([
    ['a track with no INDEX 01', two(['TRACK 02 AUDIO', 'INDEX 00 02:00:00'])],
    ['starts that go back', two(['TRACK 02 AUDIO', 'INDEX 01 00:30:00'])],
    ['starts that repeat', two(['TRACK 02 AUDIO', 'INDEX 01 01:00:00'])],
    ['a start at the end of the file', two(['TRACK 02 AUDIO', 'INDEX 01 10:00:00'])],
    ['a start past the end of the file', two(['TRACK 02 AUDIO', 'INDEX 01 11:00:00'])],
    ['an impossible frame number', two(['TRACK 02 AUDIO', 'INDEX 01 02:00:75'])],
    ['a repeated track number', two(['TRACK 01 AUDIO', 'INDEX 01 02:00:00'])],
  ])('returns null for %s while still counting two tracks', (_name, text) => {
    expect(tracksOf(text)).toBeNull();
    expect(cueTrackCounts([{ relativePath: 'a.cue', text }], ['album.flac']).get('album.flac')).toBe(2);
  });

  const good = two(['TRACK 02 AUDIO', 'INDEX 01 02:00:00']);

  it('returns null when the file duration is unknown, or the image is not FLAC', () => {
    expect(tracksOf(good)).toHaveLength(2);
    expect(tracksOf(good, null)).toBeNull();
    expect(tracksOf(good.replace('album.wav', 'album.ape'), 600_000, 'album.ape')).toBeNull();
  });

  it('is not an image when each FILE holds one track, gaps appended to the previous file included', () => {
    const text = [
      'FILE "01.wav" WAVE',
      'TRACK 01 AUDIO',
      'INDEX 01 00:00:00',
      'TRACK 02 AUDIO',
      'INDEX 00 03:00:00',
      'FILE "02.wav" WAVE',
      'INDEX 01 00:00:00',
    ].join('\n');
    const files = cueFiles([{ relativePath: 'a.cue', text }], ['01.flac', '02.flac']);
    expect([...files].map(([path, file]) => [path, cueTrackCount(file)])).toEqual([
      ['01.flac', 1],
      ['02.flac', 1],
    ]);
    expect(cueImageTracks('01.flac', files.get('01.flac'), 200_000)).toBeNull();
  });
});

describe('cueFiles sheet choice', () => {
  const image = (name: string, title: string) =>
    [
      `FILE "${name}" WAVE`,
      'TRACK 01 AUDIO',
      `TITLE "${title}"`,
      'INDEX 01 00:00:00',
      'TRACK 02 AUDIO',
      'INDEX 01 01:00:00',
    ].join('\n');
  const titleOf = (cues: { relativePath: string; text: string }[]) =>
    cueFiles(cues, ['album.flac']).get('album.flac')?.entries[0]?.title;

  it('prefers the sheet naming the image exactly over one matched by stem', () => {
    expect(
      titleOf([
        { relativePath: 'a.cue', text: image('album.wav', 'stem') },
        { relativePath: 'b.cue', text: image('album.flac', 'exact') },
      ]),
    ).toBe('exact');
  });

  it('takes the first by file name between equals', () => {
    expect(
      titleOf([
        { relativePath: 'b.cue', text: image('album.wav', 'second') },
        { relativePath: 'a.cue', text: image('album.wav', 'first') },
      ]),
    ).toBe('first');
  });
});
