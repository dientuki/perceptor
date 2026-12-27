import { EncodeCancelledError } from '../encode/cancellation';
import { runFfmpegCapture } from '../ffmpeg/capture';

export type Loudness = { silent: true } | { silent: false; lufs: number; peak: number };

const STDERR_TAIL = 2_000;
const SILENT_LUFS = -70;

// Spec 178, REQ-3 REQ-6 REQ-8
function filterGraph(count: number): string {
  const astats = 'astats=measure_perchannel=none:measure_overall=Peak_level';
  if (count === 1) return `[0:a:0]${astats},ebur128=framelog=quiet[out]`;
  const indexes = [...Array(count).keys()];
  const chains = indexes.map(
    (i) => `[${i}:a:0]${astats},aformat=sample_fmts=flt:sample_rates=48000:channel_layouts=stereo[a${i}]`,
  );
  const labels = indexes.map((i) => `[a${i}]`).join('');
  return `${chains.join(';')};${labels}concat=n=${count}:v=0:a=1,ebur128=framelog=quiet[out]`;
}

// Spec 178, REQ-6 NFR-1
function parseLoudness(stderr: string, count: number): Loudness {
  const summaries = [
    ...stderr.matchAll(
      /^\[Parsed_ebur128_\d+ @ [^\]]*\] Summary:\s*Integrated loudness:\s*I:\s*(\S+) LUFS/gm,
    ),
  ];
  const value = summaries.at(-1)?.[1];
  if (value === undefined) throw new Error('loudness: no ebur128 summary in the FFmpeg output');
  const lufs = value === '-inf' ? -Infinity : Number(value);
  if (lufs <= SILENT_LUFS) return { silent: true };
  if (!Number.isFinite(lufs)) throw new Error(`loudness: unreadable integrated loudness "${value}"`);

  const peaks = [...stderr.matchAll(/^\[Parsed_astats_\d+ @ [^\]]*\] Peak level dB:\s*(\S+)/gm)].map(
    (match) => (match[1] === '-inf' ? 0 : 10 ** (Number(match[1]) / 20)),
  );
  if (peaks.length !== count || !peaks.every(Number.isFinite)) {
    throw new Error(`loudness: read ${peaks.length} usable peaks for ${count} inputs`);
  }
  return { silent: false, lufs, peak: Math.max(...peaks) };
}

// Spec 178, REQ-3 REQ-6 NFR-2
export async function measureLoudness(paths: string[], signal: AbortSignal): Promise<Loudness> {
  if (paths.length === 0) throw new Error('loudness: nothing to measure');
  const result = await runFfmpegCapture(
    [
      '-hide_banner', '-nostdin', '-nostats', '-loglevel', 'info',
      ...paths.flatMap((path) => ['-i', path]),
      '-filter_complex', filterGraph(paths.length),
      '-map', '[out]', '-f', 'null', '-',
    ],
    signal,
  );
  if (signal.aborted) throw new EncodeCancelledError();
  if (result.code !== 0) {
    throw new Error(`loudness: ffmpeg exited ${result.code}: ${result.stderr.slice(-STDERR_TAIL)}`);
  }
  return parseLoudness(result.stderr, paths.length);
}
