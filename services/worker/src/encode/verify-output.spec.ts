// The output check is the last thing between a bad encode and a deleted source. A rule that goes
// missing lets a truncated or damaged file replace a good one and reads COMPLETED; a rule that is
// too strict rejects good files for good. Neither raises an error anywhere else.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ getMetadata: vi.fn(), capture: vi.fn() }));

vi.mock('../ffmpeg/metadata', () => ({ getMetadata: m.getMetadata }));
vi.mock('../ffmpeg/capture', () => ({ runFfmpegCapture: m.capture }));

import { EncodeCancelledError } from './cancellation';
import {
  compareEnds,
  compareTracks,
  outputCut,
  readExpectedTracks,
  sampleStretches,
  sourceEnd,
  verifyOutput,
} from './verify-output';
import { ERROR_ENCODE_OUTPUT_INVALID } from '../i18n/error-keys';

const SOURCE = '/d/in.mkv';
const OUTPUT = '/o/out.part.mkv';

const sourceStreams = [
  { index: 0, codec_type: 'video' },
  { index: 1, codec_type: 'audio', tags: { language: 'fra' } },
  { index: 2, codec_type: 'audio', tags: { language: 'eng' } },
  { index: 3, codec_type: 'subtitle', tags: { language: 'spa' } },
];
const args = [
  '-i', SOURCE, '-map', '0:v:0', '-c:v', 'libsvtav1', '-metadata:s:v:0', 'title=AV1',
  '-map', '0:2', '-metadata:s:a:0', 'title=English', '-metadata:s:a:0', 'language=eng',
  '-map', '0:1', '-metadata:s:a:1', 'language=fra',
  '-map', '0:3', '-metadata:s:s:0', 'language=spa',
  '-map_metadata:g', '-1', '-y', '/d/in.working.mkv',
];
const goodOutput = [
  { index: 0, codec_type: 'video' },
  { index: 1, codec_type: 'audio', tags: { language: 'eng' } },
  { index: 2, codec_type: 'audio', tags: { language: 'fre' } },
  { index: 3, codec_type: 'subtitle', tags: { language: 'spa' } },
];
const expected = readExpectedTracks(args, sourceStreams);

describe('readExpectedTracks', () => {
  it('reads every map in order with its audio and subtitle language', () => {
    expect(expected).toEqual([
      { type: 'video', sourceIndex: 0, language: null },
      { type: 'audio', sourceIndex: 2, language: 'eng' },
      { type: 'audio', sourceIndex: 1, language: 'fra' },
      { type: 'subtitle', sourceIndex: 3, language: 'spa' },
    ]);
  });

  it.each([
    ['no map at all', ['-i', 'x', '-y', 'out.mkv']],
    ['an unknown spelling', ['-map', '0:v:0', '-map', '0:a?']],
    ['a stream the source does not have', ['-map', '0:v:0', '-map', '0:9']],
    ['no video map', ['-map', '0:1']],
  ])('throws on %s instead of expecting nothing', (_name, list) => {
    expect(() => readExpectedTracks(list, sourceStreams)).toThrow(/cannot understand/);
  });
});

describe('compareTracks', () => {
  it('passes a matching output, /T and /B codes included', () => {
    expect(compareTracks(expected, goodOutput)).toBeNull();
  });

  it.each([
    ['video', 0],
    ['audio', 2],
    ['subtitle', 3],
  ])('rejects a missing %s track', (type, index) => {
    expect(compareTracks(expected, goodOutput.filter((s) => s.index !== index))).toMatch(new RegExp(`${type} tracks`));
  });

  it('rejects an extra track', () => {
    expect(compareTracks(expected, [...goodOutput, { index: 4, codec_type: 'audio' }])).toMatch(/audio tracks/);
  });

  it('rejects a wrong language at its position', () => {
    const swapped = [goodOutput[0], goodOutput[2], goodOutput[1], goodOutput[3]];
    expect(compareTracks(expected, swapped)).toBe('audio track 1 is tagged fre, expected eng');
  });

  it('reads a missing language as und', () => {
    const untagged = [{ type: 'video' as const, sourceIndex: 0, language: null }, { type: 'audio' as const, sourceIndex: 1, language: 'und' }];
    expect(compareTracks(untagged, [{ codec_type: 'video' }, { codec_type: 'audio' }])).toBeNull();
  });
});

describe('duration rules', () => {
  const ends = [{ label: 'audio track 2', outputIndex: 2, expected: 5400 }];

  it('accepts a difference inside the tolerance and rejects one beyond it, in either direction', () => {
    expect(compareEnds(ends, new Map([[2, 5398.1]]), 0)).toBeNull();
    expect(compareEnds(ends, new Map([[2, 3120.4]]), 0)).toBe('audio track 2 ends at 3120.4 s, expected 5400.0 s');
    expect(compareEnds(ends, new Map([[2, 5403]]), 0)).not.toBeNull();
  });

  it('rejects a track with no packet in the window', () => {
    expect(compareEnds(ends, new Map(), 5340)).toMatch(/no packet after 5340.0 s/);
  });

  it('subtracts the start time from a packet end and falls back to the declared duration', () => {
    expect(sourceEnd({}, 5401, 601)).toBe(4800);
    expect(sourceEnd({ duration: '90.5' }, undefined, 601)).toBe(90.5);
    expect(sourceEnd({ tags: { DURATION: '01:02:03.500000000' } }, undefined, 0)).toBe(3723.5);
    expect(sourceEnd({}, undefined, 0)).toBeUndefined();
  });

  it('cuts at the smaller of the trim and the sample length', () => {
    expect(outputCut(null, undefined)).toBeNull();
    expect(outputCut(500, '30')).toBe(30);
    expect(outputCut(20, '30')).toBe(20);
    expect(outputCut(500, 'abc')).toBe(500);
  });

  it('samples the start, the middle and the end, clamped for a short file', () => {
    expect(sampleStretches(100).map((s) => s.from)).toEqual([0, 47.5, 95]);
    expect(sampleStretches(3)).toEqual([{ name: 'start', from: 0, to: 3 }]);
  });
});

interface Fake {
  startTime: number;
  sourcePacketEnds: Record<number, number>;
  outputPacketEnds: Record<number, number>;
  sample: (selector: string, from: number) => { frames?: Record<number, number>; stderr?: string; code?: number };
  sourceData: (index: number, from: number, to: number) => boolean;
}

function packets(ends: Record<number, number>): string {
  return Object.entries(ends)
    .map(([index, end]) => `packet|stream_index=${index}|pts_time=${end - 0.02}|duration_time=0.02`)
    .join('\n');
}

let fake: Fake;
const signal = () => new AbortController().signal;
const metadata = () => ({ format: { duration: '100', start_time: String(fake.startTime) }, streams: sourceStreams });
const run = (over: Partial<Parameters<typeof verifyOutput>[0]> = {}) =>
  verifyOutput({ source: SOURCE, output: OUTPUT, metadata: metadata(), args, cut: null, signal: signal(), ...over });
const rejection = async (over: Partial<Parameters<typeof verifyOutput>[0]> = {}): Promise<string> => {
  const error = await run(over).then(
    () => null,
    (e) => e,
  );
  expect(error).toMatchObject({ key: ERROR_ENCODE_OUTPUT_INVALID });
  return error.params.detail;
};

describe('verifyOutput', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fake = {
      startTime: 0,
      sourcePacketEnds: { 0: 100, 1: 100, 2: 100 },
      outputPacketEnds: { 0: 100, 1: 100, 2: 100 },
      sample: () => ({ frames: { 0: 125, 1: 250, 2: 250 } }),
      sourceData: () => true,
    };
    m.getMetadata.mockReset().mockResolvedValue({ metadata: { streams: goodOutput } });
    m.capture.mockReset().mockImplementation(async (list: string[]) => {
      const file = list[list.length - 1];
      const interval = list[list.indexOf('-read_intervals') + 1].split('%').map(Number);
      const ok = (stdout: string) => ({ code: 0, stderr: '', stdoutBytes: stdout.length, stdout });
      if (list.includes('-count_frames')) {
        const answer = fake.sample(list[list.indexOf('-select_streams') + 1], interval[0]);
        const streams = Object.entries(answer.frames ?? {}).map(([index, n]) => ({ index: Number(index), nb_read_frames: String(n) }));
        return { ...ok(JSON.stringify({ streams })), stderr: answer.stderr ?? '', code: answer.code ?? 0 };
      }
      if (list.includes('-select_streams')) {
        const index = Number(list[list.indexOf('-select_streams') + 1]);
        const has = fake.sourceData(index, interval[0], interval[1]);
        return ok(has ? packets({ [index]: interval[0] + 2 }) : '');
      }
      return ok(packets(file === SOURCE ? fake.sourcePacketEnds : fake.outputPacketEnds));
    });
  });

  it('passes a good output', async () => {
    await expect(run()).resolves.toBeUndefined();
    expect(m.capture.mock.calls.filter((c) => c[0].includes('-count_frames'))).toHaveLength(6);
  });

  it('rejects an output that lost a track', async () => {
    m.getMetadata.mockResolvedValue({ metadata: { streams: goodOutput.slice(0, 3) } });
    expect(await rejection()).toBe('expected 1 subtitle tracks, found 0');
  });

  it('rejects a short video and a short audio track', async () => {
    fake.outputPacketEnds = { 0: 60, 1: 100, 2: 100 };
    expect(await rejection()).toMatch(/^video track 1 ends at 60.0 s/);
    fake.outputPacketEnds = { 0: 100, 1: 100, 2: 60 };
    expect(await rejection()).toMatch(/^audio track 2 ends at 60.0 s/);
  });

  it('passes a trimmed file and a sample encode', async () => {
    fake.outputPacketEnds = { 0: 30, 1: 30, 2: 30 };
    await expect(run({ cut: 30 })).resolves.toBeUndefined();
    await expect(run({ cut: outputCut(null, '30') })).resolves.toBeUndefined();
  });

  it('passes a source whose clock starts at 601 s', async () => {
    fake.startTime = 601;
    fake.sourcePacketEnds = { 0: 701, 1: 701, 2: 701 };
    await expect(run()).resolves.toBeUndefined();
    const sourceRead = m.capture.mock.calls[0][0];
    expect(sourceRead[sourceRead.indexOf('-read_intervals') + 1]).toBe('641.000%');
  });

  it('passes an audio track that legitimately ends early', async () => {
    fake.sourcePacketEnds = { 0: 100, 1: 40, 2: 100 };
    fake.outputPacketEnds = { 0: 100, 1: 100, 2: 40 };
    fake.sample = (_selector, from) => ({ frames: { 0: 125, 1: 250, 2: from > 40 ? 0 : 250 } });
    fake.sourceData = (index, from) => !(index === 1 && from >= 40);
    await expect(run()).resolves.toBeUndefined();
  });

  it('rejects anything on stderr although ffprobe exits 0', async () => {
    fake.sample = (selector) => ({ frames: { 0: 125, 1: 250, 2: 250 }, stderr: selector === 'a' ? 'Error decoding\n' : '' });
    expect(await rejection()).toBe('the audio at the start of the file does not decode: Error decoding');
  });

  it('rejects a sample that exits non-zero', async () => {
    fake.sample = () => ({ code: 1 });
    expect(await rejection()).toMatch(/does not decode: ffprobe exited with 1/);
  });

  it('rejects a track with no frames where the source has data', async () => {
    fake.sample = (_selector, from) => ({ frames: { 0: 125, 1: from > 0 ? 0 : 250, 2: 250 } });
    expect(await rejection()).toBe('audio track 1 has no decoded frame at the middle of the file');
  });

  it('reads the source stretch on the source clock', async () => {
    fake.startTime = 601;
    fake.sourcePacketEnds = { 0: 701, 1: 701, 2: 701 };
    fake.sample = () => ({ frames: { 0: 125, 2: 250 } });
    const asked: number[] = [];
    fake.sourceData = (index, from) => {
      asked.push(index, from);
      return false;
    };
    await expect(run()).resolves.toBeUndefined();
    expect(asked.slice(0, 2)).toEqual([2, 601]);
  });

  it('skips and logs only the duration of a source track that cannot be measured', async () => {
    fake.sourcePacketEnds = { 0: 100, 1: 100 };
    fake.outputPacketEnds = { 0: 100, 1: 7, 2: 100 };
    await expect(run()).resolves.toBeUndefined();
    expect(console.log).toHaveBeenCalledWith('[verify] audio track 1: the source end cannot be read, duration not compared');
  });

  it('rejects an output that cannot be read at all', async () => {
    m.getMetadata.mockRejectedValue(new Error('Invalid data found'));
    expect(await rejection()).toMatch(/could not be checked: Invalid data found/);
  });

  it('rejects arguments it cannot understand', async () => {
    expect(await rejection({ args: ['-y', 'x'] })).toMatch(/cannot understand/);
  });

  it('reports a cancellation, never a rejection, when aborted during a probe', async () => {
    const controller = new AbortController();
    m.capture.mockImplementation(async () => {
      controller.abort();
      throw new EncodeCancelledError();
    });
    await expect(run({ signal: controller.signal })).rejects.toBeInstanceOf(EncodeCancelledError);
    m.getMetadata.mockImplementation(async () => {
      controller.abort();
      throw new Error('killed');
    });
    await expect(run({ signal: controller.signal })).rejects.toBeInstanceOf(EncodeCancelledError);
  });
});
