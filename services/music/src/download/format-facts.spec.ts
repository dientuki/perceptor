// Defends against recording a download that does not match the file on disk. A misparsed after_move
// line (an abr of NA, a duration with decimals, a file name containing the field separator) makes
// api store a wrong codec, a null bitrate read as zero, or a path that does not exist, and every
// status still reads DOWNLOADED.

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isDownloadedFileInPlace, parseFormatFacts } from './format-facts';
import { FACTS_PREFIX } from './ytdlp-args';

const line = (body: string) => `${FACTS_PREFIX}${body}`;

describe('parseFormatFacts', () => {
  it('parses an Opus in WebM download', () => {
    expect(parseFormatFacts(line('/downloads/music/a/42.webm|webm|opus|129.478|384.041'))).toEqual({
      filePath: '/downloads/music/a/42.webm',
      fileName: '42.webm',
      container: 'webm',
      codec: 'opus',
      bitrateKbps: 129,
      durationMs: 384_041,
    });
  });

  it('keeps an AAC codec string as yt-dlp reports it', () => {
    const facts = parseFormatFacts(line('/d/7.m4a|m4a|mp4a.40.2|129.0|201'));
    expect(facts?.codec).toBe('mp4a.40.2');
    expect(facts?.container).toBe('m4a');
    expect(facts?.durationMs).toBe(201_000);
  });

  it('reads an abr of NA as an unknown bitrate, never zero', () => {
    expect(parseFormatFacts(line('/d/7.webm|webm|opus|NA|200.5'))?.bitrateKbps).toBeNull();
  });

  it('rounds a duration with decimals to milliseconds', () => {
    expect(parseFormatFacts(line('/d/7.webm|webm|opus|160|283.2195'))?.durationMs).toBe(283_220);
  });

  it('keeps a | inside the file path by reading the fields from the right', () => {
    const facts = parseFormatFacts(line('/downloads/music/AC|DC - Back|in Black/1.webm|webm|opus|130|255'));
    expect(facts?.filePath).toBe('/downloads/music/AC|DC - Back|in Black/1.webm');
    expect(facts?.fileName).toBe('1.webm');
  });

  it('rejects a missing line, a foreign line and a truncated one', () => {
    expect(parseFormatFacts(null)).toBeNull();
    expect(parseFormatFacts('[download] 100% of 3.2MiB')).toBeNull();
    expect(parseFormatFacts(line('/d/7.webm|webm|opus'))).toBeNull();
  });

  it('rejects a line without codec, container or duration', () => {
    expect(parseFormatFacts(line('/d/7.webm|webm|NA|130|200'))).toBeNull();
    expect(parseFormatFacts(line('/d/7.webm|NA|opus|130|200'))).toBeNull();
    expect(parseFormatFacts(line('/d/7.webm|webm|opus|130|NA'))).toBeNull();
    expect(parseFormatFacts(line('/d/7.webm|webm|none|130|200'))).toBeNull();
  });

  it('rejects a file whose extension does not match the reported container', () => {
    expect(parseFormatFacts(line('/d/7.part|webm|opus|130|200'))).toBeNull();
  });
});

describe('isDownloadedFileInPlace', () => {
  let dir: string | null = null;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = null;
  });

  it('accepts a non-empty file directly inside outputDir', async () => {
    dir = await mkdtemp(join(tmpdir(), 'music-facts-'));
    await writeFile(join(dir, '7.webm'), 'audio');
    const facts = parseFormatFacts(line(`${dir}/7.webm|webm|opus|130|200`))!;
    expect(await isDownloadedFileInPlace(facts, dir)).toBe(true);
  });

  it('refuses a file that is not where yt-dlp says, is empty, or sits outside outputDir', async () => {
    dir = await mkdtemp(join(tmpdir(), 'music-facts-'));
    await writeFile(join(dir, 'empty.webm'), '');
    const missing = parseFormatFacts(line(`${dir}/7.webm|webm|opus|130|200`))!;
    const empty = parseFormatFacts(line(`${dir}/empty.webm|webm|opus|130|200`))!;
    expect(await isDownloadedFileInPlace(missing, dir)).toBe(false);
    expect(await isDownloadedFileInPlace(empty, dir)).toBe(false);
    expect(await isDownloadedFileInPlace(empty, join(dir, 'elsewhere'))).toBe(false);
  });
});
