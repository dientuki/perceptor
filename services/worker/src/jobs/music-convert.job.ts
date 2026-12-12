import type { Job } from 'bullmq';
import { chmod, rename, rm } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import type { MusicConvertJob } from '../queue/types';
import {
  musicConvertDetails,
  musicConvertFailed,
  musicConvertStarted,
  musicTrackConverted,
} from '../api/music-convert-reports';
import type { MusicConversion, MusicConvertedFacts, MusicConvertSegment } from '../api/music-convert-reports';
import { getMetadata } from '../ffmpeg/metadata';
import { runFfmpegCapture } from '../ffmpeg/capture';
import { EncodeCancelledError, musicConvertCancellation } from '../encode/cancellation';
import { decideConversion, standardContainerFor } from '../music/decide-conversion';
import type { ConversionDecision, MusicProbe } from '../music/decide-conversion';
import { sourceFacts } from '../music/source-facts';
import { readMp3BitrateMode } from '../music/mp3-bitrate-mode';
import { buildMusicConvertArgs, convertTempPath, isMsSegment, segmentSuffix } from '../music/convert-args';
import { KeyedError } from '../i18n/keyed-error';
import {
  ERROR_MUSIC_CONVERT_FAILED,
  ERROR_MUSIC_CONVERT_UNREADABLE,
  ERROR_MUSIC_DOWNLOAD_GONE,
} from '../i18n/error-keys';

const LOG = '[music-convert]';
const STDERR_TAIL = 2_000;

type ProbedFacts = Pick<MusicConvertedFacts, 'container' | 'codec' | 'bitrateKbps' | 'durationMs'>;
type SourceMeasure = Pick<
  MusicConvertedFacts,
  'sourceCodec' | 'sourceBitrateKbps' | 'sourceBitrateMode' | 'sourceBitDepth' | 'sourceSampleRateHz'
>;

class GoneError extends Error {}

function positiveInt(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

// Spec 127, REQ-9
export function probedFacts(metadata: MusicProbe): ProbedFacts | null {
  const audio = (metadata.streams ?? []).find((s) => s.codec_type === 'audio');
  const codec = typeof audio?.codec_name === 'string' ? audio.codec_name.toLowerCase() : '';
  const container = (metadata.format?.format_name ?? '').split(',')[0]?.trim() ?? '';
  if (!audio || codec === '' || container === '') {
    return null;
  }

  const streamBitrate = Number(audio.bit_rate);
  const formatBitrate = Number(metadata.format?.bit_rate);
  const bitrate = Number.isFinite(streamBitrate) && streamBitrate > 0 ? streamBitrate : formatBitrate;
  const formatDuration = Number(metadata.format?.duration);
  const duration = Number.isFinite(formatDuration) && formatDuration > 0 ? formatDuration : Number(audio.duration);

  return {
    container,
    codec,
    bitrateKbps: positiveInt(bitrate / 1000),
    durationMs: positiveInt(duration * 1000),
  };
}

// Spec 136, REQ-1 REQ-2
async function measureSource(metadata: MusicProbe, inputPath: string): Promise<SourceMeasure> {
  try {
    const facts = sourceFacts(metadata);
    const sourceBitrateMode = facts.sourceCodec === 'mp3' ? await readMp3BitrateMode(inputPath) : null;
    return { ...facts, sourceBitrateMode };
  } catch (err) {
    console.error(`${LOG} could not measure the source ${inputPath}:`, err);
    return {
      sourceCodec: null,
      sourceBitrateKbps: null,
      sourceBitrateMode: null,
      sourceBitDepth: null,
      sourceSampleRateHz: null,
    };
  }
}

// Spec 162, REQ-6
function msSegmentDecision(decision: ConversionDecision): ConversionDecision {
  if (decision.outcome !== 'KEPT') {
    return decision;
  }
  const container = standardContainerFor(decision.sourceCodec);
  if (!container) {
    return { outcome: 'UNREADABLE' };
  }
  return { outcome: 'REMUXED', sourceCodec: decision.sourceCodec, ...container };
}

// Spec 141, REQ-6
function segmentDecision(decision: ConversionDecision): ConversionDecision {
  if (decision.outcome !== 'KEPT' && decision.outcome !== 'REMUXED') {
    return decision;
  }
  return {
    outcome: 'CONVERTED',
    sourceCodec: decision.sourceCodec,
    target: 'flac',
    extension: '.flac',
    ffmpegFormat: 'flac',
  };
}

// Spec 127, NFR-3
async function reportOrGone<T>(id: number, send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (err) {
    if (err instanceof KeyedError && err.key === ERROR_MUSIC_DOWNLOAD_GONE) {
      throw new GoneError();
    }
    throw err;
  }
}

async function removeWritten(path: string | null, inputPath: string): Promise<void> {
  if (path === null || path === inputPath) {
    return;
  }
  await rm(path, { force: true }).catch((err) => {
    console.error(`${LOG} could not remove ${path}:`, err);
  });
}

async function reportFailure(id: number, errorKey: string): Promise<void> {
  try {
    await reportOrGone(id, () => musicConvertFailed(id, errorKey, true));
  } catch (err) {
    if (err instanceof GoneError) {
      console.log(`${LOG} ${id}: download gone, reporting nothing`);
      return;
    }
    console.error(`${LOG} ${id}: musicConvertFailed(${errorKey}) was refused:`, err);
  }
}

// Spec 127, REQ-3 REQ-6 REQ-9 REQ-10 REQ-11 NFR-3 T011; Spec 141, REQ-6 NFR-2
export async function handleMusicConvert(job: Job<MusicConvertJob>): Promise<void> {
  const id = job.data?.trackDownloadId;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    console.error(`${LOG} malformed payload, discarding: ${JSON.stringify(job.data)}`);
    return;
  }

  let inputPath: string;
  let targetFormat: string;
  let conversionEnabled: boolean;
  let segment: MusicConvertSegment | null;
  try {
    const details = await reportOrGone(id, () => musicConvertDetails(id));
    ({ inputPath, targetFormat, conversionEnabled } = details);
    segment = details.segment ?? null;
    await reportOrGone(id, () => musicConvertStarted(id));
  } catch (err) {
    if (err instanceof GoneError) {
      console.log(`${LOG} ${id}: download gone, reporting nothing`);
      return;
    }
    if (err instanceof KeyedError) {
      console.error(`${LOG} ${id}: api refused the job with ${err.key}, stopping`);
      return;
    }
    throw err;
  }

  let metadata: MusicProbe;
  try {
    ({ metadata } = await getMetadata(inputPath));
  } catch (err) {
    console.error(`${LOG} ${id}: could not probe ${inputPath}:`, err);
    await reportFailure(id, ERROR_MUSIC_CONVERT_UNREADABLE);
    return;
  }

  // Spec 162, REQ-6
  if (segment !== null && (segment.startMs != null) === (segment.startFrame != null)) {
    console.error(`${LOG} ${id}: segment must carry a frame range or a millisecond range: ${JSON.stringify(segment)}`);
    await reportFailure(id, ERROR_MUSIC_CONVERT_FAILED);
    return;
  }

  const source = await measureSource(metadata, inputPath);
  const whole = decideConversion({ metadata, inputPath, targetFormat, conversionEnabled });
  const decision =
    segment === null ? whole : isMsSegment(segment) ? msSegmentDecision(whole) : segmentDecision(whole);
  console.log(
    `${LOG} ${id}: ${inputPath} target=${targetFormat} enabled=${conversionEnabled} -> ${decision.outcome}`,
  );

  if (decision.outcome === 'UNREADABLE') {
    await reportFailure(id, ERROR_MUSIC_CONVERT_UNREADABLE);
    return;
  }

  if (decision.outcome === 'KEPT') {
    const facts = probedFacts(metadata);
    if (!facts) {
      await reportFailure(id, ERROR_MUSIC_CONVERT_UNREADABLE);
      return;
    }
    await deliver(id, { relativePath: basename(inputPath), conversion: 'KEPT', ...facts, ...source }, null, inputPath);
    return;
  }

  const audio = (metadata.streams ?? []).find((s) => s.codec_type === 'audio');
  if (segment !== null && !isMsSegment(segment) && source.sourceSampleRateHz === null) {
    await reportFailure(id, ERROR_MUSIC_CONVERT_UNREADABLE);
    return;
  }

  const tempPath = convertTempPath(inputPath, segment);
  const suffix = segment === null ? '' : segmentSuffix(segment);
  const finalPath = join(
    dirname(inputPath),
    `${basename(inputPath, extname(inputPath))}${suffix}${decision.extension}`,
  );
  const signal = musicConvertCancellation.register(id);
  let written: string | null = null;

  try {
    let facts: ProbedFacts;
    try {
      await rm(tempPath, { force: true });
      const args = buildMusicConvertArgs(
        inputPath,
        decision,
        audio?.sample_rate,
        segment,
        source.sourceBitDepth,
      );
      const result = await runFfmpegCapture(args, signal);
      if (signal.aborted) {
        throw new EncodeCancelledError();
      }
      if (result.code !== 0) {
        throw new Error(`ffmpeg exited with code ${result.code}: ${result.stderr.slice(-STDERR_TAIL)}`);
      }

      await rename(tempPath, finalPath);
      written = finalPath;
      await chmod(finalPath, 0o664);

      const probed = probedFacts((await getMetadata(finalPath)).metadata);
      if (!probed) {
        throw new Error(`the converted file ${finalPath} has no readable audio`);
      }
      facts = probed;
    } catch (err) {
      await rm(tempPath, { force: true }).catch((rmErr) => {
        console.error(`${LOG} ${id}: could not remove ${tempPath}:`, rmErr);
      });
      await removeWritten(written, inputPath);

      if (err instanceof EncodeCancelledError) {
        console.log(`${LOG} ${id}: cancelled, reporting nothing`);
        return;
      }
      console.error(`${LOG} ${id}: conversion failed:`, err);
      await reportFailure(id, ERROR_MUSIC_CONVERT_FAILED);
      return;
    }

    if (signal.aborted) {
      await removeWritten(written, inputPath);
      console.log(`${LOG} ${id}: cancelled, reporting nothing`);
      return;
    }

    const conversion: MusicConversion =
      segment !== null && !isMsSegment(segment) && decision.outcome === 'CONVERTED' && decision.target === 'flac'
        ? 'REMUXED'
        : decision.outcome;
    await deliver(id, { relativePath: basename(finalPath), conversion, ...facts, ...source }, written, inputPath);
  } finally {
    musicConvertCancellation.release(id);
  }
}

async function deliver(
  id: number,
  facts: MusicConvertedFacts,
  written: string | null,
  inputPath: string,
): Promise<void> {
  try {
    await reportOrGone(id, () => musicTrackConverted(id, facts));
    console.log(`${LOG} ${id}: ${facts.conversion} ${facts.relativePath} (${facts.codec}/${facts.container})`);
  } catch (err) {
    if (err instanceof GoneError) {
      await removeWritten(written, inputPath);
      console.log(`${LOG} ${id}: download gone, removed what this job wrote, reporting nothing`);
      return;
    }
    if (err instanceof KeyedError) {
      console.error(`${LOG} ${id}: musicTrackConverted was refused with ${err.key}, stopping`);
      return;
    }
    throw err;
  }
}
