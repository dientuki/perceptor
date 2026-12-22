import { EncodeCancelledError } from './cancellation';
import { parsePacketEnds, readPacketEnds } from './stream-end-trim';
import { runFfmpegCapture } from '../ffmpeg/capture';
import { getMetadata } from '../ffmpeg/metadata';
import { normalizeIso3 } from '../ffmpeg/iso639';
import { KeyedError } from '../i18n/keyed-error';
import { renderMessage } from '../i18n/messages.en';
import { ERROR_ENCODE_OUTPUT_INVALID } from '../i18n/error-keys';

// Spec 177, NFR-2
export const OUTPUT_END_TOLERANCE_SECONDS = 2;
export const OUTPUT_END_WINDOW_SECONDS = 60;
export const OUTPUT_SAMPLE_SECONDS = 5;
const SAMPLE_EDGE_SECONDS = 0.5;

export type TrackType = 'video' | 'audio' | 'subtitle';

export interface ExpectedTrack {
  type: TrackType;
  sourceIndex: number;
  language: string | null;
}

export interface TrackEnd {
  label: string;
  outputIndex: number;
  expected: number | undefined;
}

export interface Stretch {
  name: 'start' | 'middle' | 'end';
  from: number;
  to: number;
}

const TRACK_TYPES: TrackType[] = ['video', 'audio', 'subtitle'];
const SPECIFIERS: Record<TrackType, string> = { video: 'v', audio: 'a', subtitle: 's' };

// Spec 177, REQ-2
export function readExpectedTracks(args: string[], sourceStreams: any[]): ExpectedTrack[] {
  const tracks: ExpectedTrack[] = [];
  const positions: Record<TrackType, number> = { video: 0, audio: 0, subtitle: 0 };

  args.forEach((arg, at) => {
    if (arg !== '-map') return;
    const value = args[at + 1] ?? '';
    let stream: any;
    if (value === '0:v:0') {
      stream = sourceStreams.find((s) => s?.codec_type === 'video');
    } else if (/^0:\d+$/.test(value)) {
      stream = sourceStreams.find((s) => s?.index === Number(value.slice(2)));
    }
    if (!stream || !TRACK_TYPES.includes(stream.codec_type)) {
      throw new Error(`cannot understand the encode arguments: -map ${value}`);
    }
    const type = stream.codec_type as TrackType;
    const flag = `-metadata:s:${SPECIFIERS[type]}:${positions[type]++}`;
    let language: string | null = null;
    args.forEach((other, k) => {
      const next = args[k + 1] ?? '';
      if (other === flag && next.startsWith('language=')) language = next.slice('language='.length);
    });
    tracks.push({ type, sourceIndex: stream.index, language });
  });

  if (!tracks.some((t) => t.type === 'video')) {
    throw new Error('cannot understand the encode arguments: no video track is mapped');
  }
  return tracks;
}

export function outputStreamsOfType(streams: any[], type: TrackType): any[] {
  return streams.filter((s) => s?.codec_type === type && s?.disposition?.attached_pic !== 1);
}

function languageOf(code: string | null | undefined): string {
  return normalizeIso3(code || 'und');
}

// Spec 177, REQ-2
export function compareTracks(expected: ExpectedTrack[], outputStreams: any[]): string | null {
  for (const type of TRACK_TYPES) {
    const wanted = expected.filter((t) => t.type === type);
    const found = outputStreamsOfType(outputStreams, type);
    if (wanted.length !== found.length) {
      return `expected ${wanted.length} ${type} tracks, found ${found.length}`;
    }
    if (type === 'video') continue;
    for (let k = 0; k < wanted.length; k++) {
      const want = languageOf(wanted[k].language);
      const got = languageOf(found[k].tags?.language);
      if (want !== got) return `${type} track ${k + 1} is tagged ${got}, expected ${want}`;
    }
  }
  return null;
}

export function declaredDuration(stream: any): number | undefined {
  const direct = Number(stream?.duration);
  if (Number.isFinite(direct) && direct > 0) return direct;

  const tag = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(String(stream?.tags?.DURATION ?? '').trim());
  if (!tag) return undefined;
  const seconds = Number(tag[1]) * 3600 + Number(tag[2]) * 60 + Number(tag[3]);
  return seconds > 0 ? seconds : undefined;
}

// Spec 177, REQ-3 REQ-9
export function sourceEnd(stream: any, packetEnd: number | undefined, startTime: number): number | undefined {
  return packetEnd !== undefined ? packetEnd - startTime : declaredDuration(stream);
}

// Spec 177, NFR-4
export function outputCut(trimAt: number | null, sampleSeconds: string | undefined): number | null {
  const sample = Number.parseFloat(sampleSeconds ?? '');
  const limits = [trimAt, Number.isFinite(sample) && sample > 0 ? sample : null].filter((n): n is number => n !== null);
  return limits.length > 0 ? Math.min(...limits) : null;
}

export function expectedEnd(end: number | undefined, cut: number | null): number | undefined {
  if (end === undefined || cut === null) return end;
  return Math.min(end, cut);
}

// Spec 177, REQ-3
export function compareEnds(tracks: TrackEnd[], outputEnds: Map<number, number>, from: number): string | null {
  for (const track of tracks) {
    if (track.expected === undefined) continue;
    const end = outputEnds.get(track.outputIndex);
    if (end === undefined) {
      return `${track.label} has no packet after ${from.toFixed(1)} s, expected it to end at ${track.expected.toFixed(1)} s`;
    }
    if (Math.abs(end - track.expected) > OUTPUT_END_TOLERANCE_SECONDS) {
      return `${track.label} ends at ${end.toFixed(1)} s, expected ${track.expected.toFixed(1)} s`;
    }
  }
  return null;
}

// Spec 177, REQ-4
export function sampleStretches(length: number | undefined): Stretch[] {
  if (length === undefined) return [{ name: 'start', from: 0, to: OUTPUT_SAMPLE_SECONDS }];

  const last = Math.max(0, length - OUTPUT_SAMPLE_SECONDS);
  const stretches: Stretch[] = [];
  for (const [name, from] of [['start', 0], ['middle', last / 2], ['end', last]] as const) {
    if (stretches.some((s) => s.from === from)) continue;
    stretches.push({ name, from, to: Math.min(from + OUTPUT_SAMPLE_SECONDS, length) });
  }
  return stretches;
}

async function sourceHasPackets(
  source: string,
  index: number,
  stretch: Stretch,
  startTime: number,
  signal: AbortSignal,
): Promise<boolean> {
  const from = startTime + stretch.from;
  const to = startTime + stretch.to;
  const result = await runFfmpegCapture(
    [
      '-v', 'error',
      '-select_streams', String(index),
      '-read_intervals', `${from.toFixed(3)}%${to.toFixed(3)}`,
      '-show_entries', 'packet=stream_index,pts_time,duration_time',
      '-of', 'compact',
      source,
    ],
    signal,
    { binary: 'ffprobe', keepStdout: true },
  );
  if (result.code !== 0) throw new Error(`ffprobe exited with ${result.code} while reading the source`);

  // The read starts at the keyframe before `from` and ends on the first packet past `to`.
  const edge = Math.min(SAMPLE_EDGE_SECONDS, (to - from) / 4);
  return (result.stdout ?? '').split(/\r?\n/).some((line) => {
    const end = parsePacketEnds(line).get(index);
    const pts = Number(/\|pts_time=([-\d.]+)/.exec(line)?.[1]);
    return end !== undefined && pts < to - edge && end > from + edge;
  });
}

interface SampledTrack {
  label: string;
  sourceIndex: number;
  outputIndex: number;
}

// Spec 177, REQ-4
async function checkSamples(
  source: string,
  output: string,
  tracks: SampledTrack[],
  selector: 'v:0' | 'a',
  stretch: Stretch,
  startTime: number,
  signal: AbortSignal,
): Promise<string | null> {
  if (tracks.length === 0) return null;

  // An absolute end, not `+5`: a relative one counts from the keyframe before `from` and can stop short of it.
  const result = await runFfmpegCapture(
    [
      '-v', 'error',
      '-count_frames',
      '-select_streams', selector,
      '-read_intervals', `${stretch.from.toFixed(3)}%${(stretch.from + OUTPUT_SAMPLE_SECONDS).toFixed(3)}`,
      '-show_entries', 'stream=index,nb_read_frames',
      '-of', 'json',
      output,
    ],
    signal,
    { binary: 'ffprobe', keepStdout: true },
  );
  const stderr = result.stderr.trim();
  if (result.code !== 0 || stderr !== '') {
    const what = selector === 'a' ? 'audio' : 'video';
    const why = stderr.split(/\r?\n/)[0].slice(0, 200) || `ffprobe exited with ${result.code}`;
    return `the ${what} at the ${stretch.name} of the file does not decode: ${why}`;
  }

  const read: { index: number; nb_read_frames?: string }[] = JSON.parse(result.stdout ?? '').streams ?? [];
  for (const track of tracks) {
    const frames = Number(read.find((s) => s.index === track.outputIndex)?.nb_read_frames);
    if (frames > 0) continue;
    if (await sourceHasPackets(source, track.sourceIndex, stretch, startTime, signal)) {
      return `${track.label} has no decoded frame at the ${stretch.name} of the file`;
    }
  }
  return null;
}

export interface VerifyOutputInput {
  source: string;
  output: string;
  metadata: any;
  args: string[];
  cut: number | null;
  signal: AbortSignal;
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new EncodeCancelledError();
}

async function inspect(input: VerifyOutputInput, differences: string[]): Promise<string | null> {
  const { source, output, metadata, args, cut, signal } = input;
  const sourceStreams: any[] = metadata?.streams ?? [];
  const expected = readExpectedTracks(args, sourceStreams);

  const { metadata: probed } = await getMetadata(output);
  throwIfAborted(signal);
  const outputStreams: any[] = probed?.streams ?? [];
  const tracksProblem = compareTracks(expected, outputStreams);
  if (tracksProblem) return tracksProblem;

  const rawStart = Number(metadata?.format?.start_time);
  const startTime = Number.isFinite(rawStart) ? rawStart : 0;
  const rawDuration = Number(metadata?.format?.duration);
  const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : undefined;

  let sourceEnds = new Map<number, number>();
  if (duration !== undefined) {
    try {
      const from = Math.max(0, startTime + duration - OUTPUT_END_WINDOW_SECONDS);
      sourceEnds = await readPacketEnds(source, from, signal);
    } catch (err) {
      if (err instanceof EncodeCancelledError) throw err;
      console.warn('[verify] could not read the source packets:', err instanceof Error ? err.message : err);
    }
  }

  const positions: Record<TrackType, number> = { video: 0, audio: 0, subtitle: 0 };
  const tracks = expected.map((track) => {
    const position = positions[track.type]++;
    return {
      type: track.type,
      label: `${track.type} track ${position + 1}`,
      sourceIndex: track.sourceIndex,
      outputIndex: outputStreamsOfType(outputStreams, track.type)[position].index as number,
    };
  });

  // Spec 177, REQ-3 REQ-9
  const ends: TrackEnd[] = [];
  for (const track of tracks) {
    if (track.type === 'subtitle') continue;
    const stream = sourceStreams.find((s) => s?.index === track.sourceIndex);
    const end = expectedEnd(sourceEnd(stream, sourceEnds.get(track.sourceIndex), startTime), cut);
    if (end === undefined) {
      console.log(`[verify] ${track.label}: the source end cannot be read, duration not compared`);
    }
    ends.push({ label: track.label, outputIndex: track.outputIndex, expected: end });
  }

  const known = ends.map((e) => e.expected).filter((n): n is number => n !== undefined);
  if (known.length > 0) {
    const from = Math.max(0, Math.min(...known) - OUTPUT_END_WINDOW_SECONDS);
    const outputEnds = await readPacketEnds(output, from, signal);
    for (const e of ends) {
      const end = outputEnds.get(e.outputIndex);
      if (end !== undefined && e.expected !== undefined) differences.push(`${e.label} ${(end - e.expected).toFixed(3)} s`);
    }
    const endsProblem = compareEnds(ends, outputEnds, from);
    if (endsProblem) return endsProblem;
  }

  const video = tracks.filter((t) => t.type === 'video');
  const audio = tracks.filter((t) => t.type === 'audio');
  const videoEnd = ends.find((e) => e.outputIndex === video[0].outputIndex)?.expected;
  const length = videoEnd ?? expectedEnd(duration, cut);
  for (const stretch of sampleStretches(length)) {
    const problem =
      (await checkSamples(source, output, video, 'v:0', stretch, startTime, signal)) ??
      (await checkSamples(source, output, audio, 'a', stretch, startTime, signal));
    if (problem) return problem;
  }
  return null;
}

// Spec 177, REQ-1 REQ-5 REQ-10
export async function verifyOutput(input: VerifyOutputInput): Promise<void> {
  const started = Date.now();
  const differences: string[] = [];
  console.log(`[verify] checking ${input.output} against ${input.source}`);

  let detail: string | null;
  try {
    throwIfAborted(input.signal);
    detail = await inspect(input, differences);
    throwIfAborted(input.signal);
  } catch (err) {
    if (err instanceof EncodeCancelledError || input.signal.aborted) throw new EncodeCancelledError();
    detail = `the output could not be checked: ${err instanceof Error ? err.message : String(err)}`;
  }

  const summary = `differences: ${differences.join(', ') || 'none measured'}; took ${Date.now() - started} ms`;
  if (detail === null) {
    console.log(`[verify] passed; ${summary}`);
    return;
  }

  console.error(`[verify] failed: ${detail}; ${summary}`);
  const params = { detail };
  throw new KeyedError(ERROR_ENCODE_OUTPUT_INVALID, renderMessage(ERROR_ENCODE_OUTPUT_INVALID, params), params);
}
