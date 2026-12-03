// Defends against a disc image reported as a single track: `api` refuses a file a `.cue`
// describes as more than one track, so a miscounted sheet, a latin1 sheet that fails to decode
// or a name that is not matched back to the listed file lets a 45-minute image through as one
// "track". Real `.cue` layouts as rippers write them (EAC single-file and per-track sheets).

import { describe, expect, it } from 'vitest';
import { cueTrackCounts, decodeCueBytes, parseCueSheet } from './cue-sheet';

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
    expect(parseCueSheet(singleFileSheet('Metallica - Metallica.flac', 12))).toEqual(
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
    expect(parseCueSheet(sheet)).toEqual(
      new Map([
        ['01 - Enter Sandman.flac', 1],
        ['02 - Sad but True.flac', 1],
        ['03.flac', 1],
      ]),
    );
  });

  it('does not count data tracks and keeps only the base name of a FILE with a folder', () => {
    const sheet = ['FILE "CD1\\image.ape" WAVE', 'TRACK 01 AUDIO', 'TRACK 02 MODE1/2352', 'TRACK 03 AUDIO'].join('\n');
    expect(parseCueSheet(sheet)).toEqual(new Map([['image.ape', 2]]));
  });
});

describe('decodeCueBytes', () => {
  it('decodes a latin1 (Windows-1252) sheet instead of failing', () => {
    const bytes = Buffer.from(singleFileSheet('Café Tacvba - Re.flac', 3), 'latin1');
    const text = decodeCueBytes(bytes);
    expect(parseCueSheet(text)).toEqual(new Map([['Café Tacvba - Re.flac', 3]]));
  });

  it('decodes UTF-8 and drops a byte order mark', () => {
    const bytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(singleFileSheet('Mägo de Oz.flac', 2), 'utf8'),
    ]);
    const text = decodeCueBytes(bytes);
    expect(text.startsWith('REM')).toBe(true);
    expect(parseCueSheet(text).get('Mägo de Oz.flac')).toBe(2);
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
      [{ relativePath: 'album.cue', text: singleFileSheet('album.wav', 12) }],
      ['album.flac'],
    );
    expect(counts.size).toBe(0);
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
