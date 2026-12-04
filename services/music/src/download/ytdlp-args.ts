import { join } from 'node:path';

export const PROGRESS_PREFIX = 'PERCEPTOR_PROGRESS ';
export const FACTS_PREFIX = 'PERCEPTOR_FACTS ';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export type YtDlpArgsInput = {
  videoId: string;
  outputDir: string;
  fileStem: string;
  cookiesPath: string | null;
};

export function isYoutubeVideoId(value: string): boolean {
  return VIDEO_ID.test(value);
}

function literal(value: string): string {
  return value.replace(/%/g, '%%');
}

export function watchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

// Spec 126, REQ-5
export function buildYtDlpArgs(input: YtDlpArgsInput): string[] {
  if (!isYoutubeVideoId(input.videoId)) throw new Error(`not a YouTube video id: ${input.videoId}`);
  if (!input.fileStem || /[/\\]/.test(input.fileStem)) throw new Error(`invalid file stem: ${input.fileStem}`);
  const args = [
    '--ignore-config',
    '-f', 'bestaudio',
    '--no-playlist',
    '--fixup', 'never',
    '--js-runtimes', 'node',
    '--newline',
    '--progress',
    '--progress-template',
    `download:${PROGRESS_PREFIX}%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s`,
    '-o', join(literal(input.outputDir), `${literal(input.fileStem)}.%(ext)s`),
    '--print', `after_move:${FACTS_PREFIX}%(filepath)s|%(ext)s|%(acodec)s|%(abr)s|%(duration)s`,
  ];
  if (input.cookiesPath !== null) args.push('--cookies', input.cookiesPath);
  args.push('--', watchUrl(input.videoId));
  return args;
}
