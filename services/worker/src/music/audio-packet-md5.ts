import { EncodeCancelledError } from '../encode/cancellation';
import { runFfmpegCapture } from '../ffmpeg/capture';

const STDERR_TAIL = 2_000;

// Spec 128, REQ-7 NFR-8
export async function audioPacketMd5(path: string, signal: AbortSignal): Promise<string> {
  const result = await runFfmpegCapture(
    ['-v', 'error', '-nostdin', '-i', path, '-map', '0:a', '-c', 'copy', '-f', 'md5', '-'],
    signal,
    { keepStdout: true },
  );
  if (signal.aborted) throw new EncodeCancelledError();
  const digest = (result.stdout ?? '').trim();
  if (result.code !== 0 || !/^MD5=[0-9a-f]{32}$/.test(digest)) {
    throw new Error(`audio hash of ${path} failed (exit ${result.code}): ${result.stderr.slice(-STDERR_TAIL)}`);
  }
  return digest;
}
