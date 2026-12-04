// Defends against a wrong bitrate mode silently written into every MP3 of a torrent: a Xing header
// read as CBR, an ID3v2 tag mistaken for audio, a codec default reported as a measurement, or a
// read error that throws and fails a conversion that had nothing wrong with it.

// Spec 136, REQ-2

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mp3BitrateModeFromBytes, readMp3BitrateMode } from './mp3-bitrate-mode';

// MPEG-1 Layer III, no CRC, 128 kbps, 44.1 kHz, joint stereo (or mono when requested)
function frame(marker: string | null, opts: { mono?: boolean; crc?: boolean; offset?: number } = {}): Buffer {
  const header = Buffer.from([0xff, opts.crc ? 0xfa : 0xfb, 0x90, opts.mono ? 0xc4 : 0x44]);
  const body = Buffer.alloc(417 - 4);
  if (marker !== null) {
    const sideInfo = opts.mono ? 17 : 32;
    const at = opts.offset ?? (opts.crc ? 2 : 0) + sideInfo;
    body.write(marker, at, 'latin1');
  }
  return Buffer.concat([header, body]);
}

function id3(size: number, footer = false): Buffer {
  const bytes = [(size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f];
  const tag = Buffer.concat([
    Buffer.from([0x49, 0x44, 0x33, 3, 0, footer ? 0x10 : 0, ...bytes]),
    Buffer.alloc(size, 0x41),
    footer ? Buffer.alloc(10, 0x33) : Buffer.alloc(0),
  ]);
  return tag;
}

describe('mp3BitrateModeFromBytes', () => {
  it('reads Xing as VBR', () => {
    expect(mp3BitrateModeFromBytes(frame('Xing'))).toBe('VBR');
  });

  it('reads Info as CBR', () => {
    expect(mp3BitrateModeFromBytes(frame('Info'))).toBe('CBR');
  });

  it('reads VBRI as VBR at its fixed offset', () => {
    expect(mp3BitrateModeFromBytes(frame('VBRI', { offset: 32 }))).toBe('VBR');
  });

  it('honours the mono side-info offset', () => {
    expect(mp3BitrateModeFromBytes(frame('Xing', { mono: true }))).toBe('VBR');
    expect(mp3BitrateModeFromBytes(frame('Info', { mono: true }))).toBe('CBR');
  });

  it('honours the CRC offset', () => {
    expect(mp3BitrateModeFromBytes(frame('Xing', { crc: true }))).toBe('VBR');
  });

  it('finds the marker near the header when the side-info offset is off', () => {
    expect(mp3BitrateModeFromBytes(frame('Xing', { offset: 20 }))).toBe('VBR');
  });

  it('returns null for a frame with no header marker', () => {
    expect(mp3BitrateModeFromBytes(frame(null))).toBeNull();
  });

  it('returns null for bytes that are not MP3, empty or truncated', () => {
    expect(mp3BitrateModeFromBytes(Buffer.from('OggS this is not an mp3 at all'))).toBeNull();
    expect(mp3BitrateModeFromBytes(Buffer.alloc(0))).toBeNull();
    expect(mp3BitrateModeFromBytes(Buffer.from([0xff, 0xfb, 0x90]))).toBeNull();
  });

  it('ignores a Layer II sync', () => {
    const layer2 = Buffer.from(frame('Xing'));
    layer2[1] = 0xfd;
    expect(mp3BitrateModeFromBytes(layer2)).toBeNull();
  });
});

describe('readMp3BitrateMode', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mp3-mode-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function file(name: string, bytes: Buffer): Promise<string> {
    const path = join(dir, name);
    await writeFile(path, bytes);
    return path;
  }

  it('reads past an ID3v2 tag', async () => {
    expect(await readMp3BitrateMode(await file('a.mp3', Buffer.concat([id3(500), frame('Xing')])))).toBe('VBR');
    expect(await readMp3BitrateMode(await file('b.mp3', Buffer.concat([id3(500), frame('Info')])))).toBe('CBR');
  });

  it('reads past an ID3v2 tag with a footer', async () => {
    expect(await readMp3BitrateMode(await file('c.mp3', Buffer.concat([id3(300, true), frame('Info')])))).toBe('CBR');
  });

  it('reads past an ID3v2 tag larger than the read window', async () => {
    expect(await readMp3BitrateMode(await file('big.mp3', Buffer.concat([id3(100_000), frame('Xing')])))).toBe('VBR');
  });

  it('is not fooled by the word Xing inside an ID3 tag', async () => {
    const tag = id3(500);
    tag.write('Xing', 100, 'latin1');
    expect(await readMp3BitrateMode(await file('d.mp3', Buffer.concat([tag, frame(null)])))).toBeNull();
  });

  it('returns null for a file with no header, a truncated file and a missing file', async () => {
    expect(await readMp3BitrateMode(await file('e.mp3', frame(null)))).toBeNull();
    expect(await readMp3BitrateMode(await file('f.mp3', frame('Xing').subarray(0, 3)))).toBeNull();
    expect(await readMp3BitrateMode(join(dir, 'missing.mp3'))).toBeNull();
  });
});
