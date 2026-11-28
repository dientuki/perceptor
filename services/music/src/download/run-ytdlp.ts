import { spawn } from 'node:child_process';
import { FACTS_PREFIX, PROGRESS_PREFIX } from './ytdlp-args';

// Spec 126, NFR-5 T012
export const YTDLP_PATH = '/opt/yt-dlp/yt-dlp';

export const ABORT_KILL_GRACE_MS = 5_000;
const STDERR_TAIL_BYTES = 64 * 1024;

export class DownloadCancelledError extends Error {
  constructor() {
    super('download cancelled');
    this.name = 'DownloadCancelledError';
  }
}

export type YtDlpOutcome = {
  exitCode: number | null;
  stderr: string;
  factsLine: string | null;
};

export type RunYtDlpOptions = {
  signal: AbortSignal;
  onProgress?: (fraction: number) => void;
  command?: string;
  killGraceMs?: number;
};

function count(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function parseProgressLine(line: string): number | null {
  if (!line.startsWith(PROGRESS_PREFIX)) return null;
  const [downloaded, total, estimate] = line.slice(PROGRESS_PREFIX.length).split('|');
  const done = count(downloaded);
  const size = count(total) ?? count(estimate);
  if (done === null || size === null) return null;
  return Math.min(1, done / size);
}

export const BOT_CHECK_STUB = 'bot-check';

export const BOT_CHECK_STDERR =
  'ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you\u2019re not a bot. Use --cookies-from-browser or ' +
  '--cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  ' +
  'for how to manually pass cookies. Also see  https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies  ' +
  'for tips on effectively exporting YouTube cookies';

// Spec 126, AC-9
export function activeYoutubeStub(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.NODE_ENV === 'production') return null;
  return env.MUSIC_YOUTUBE_STUB === BOT_CHECK_STUB ? BOT_CHECK_STUB : null;
}

// Spec 126, REQ-5 REQ-8
export function runYtDlp(args: string[], options: RunYtDlpOptions): Promise<YtDlpOutcome> {
  const { signal, onProgress } = options;
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DownloadCancelledError());
      return;
    }
    if (options.command === undefined && activeYoutubeStub() !== null) {
      resolve({ exitCode: 1, stderr: BOT_CHECK_STDERR, factsLine: null });
      return;
    }
    const child = spawn(options.command ?? YTDLP_PATH, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdoutRest = '';
    let stderr = '';
    let factsLine: string | null = null;
    let killTimer: NodeJS.Timeout | null = null;
    let settled = false;

    const onLine = (line: string) => {
      if (line.startsWith(FACTS_PREFIX)) {
        factsLine = line;
        return;
      }
      const fraction = parseProgressLine(line);
      if (fraction !== null) onProgress?.(fraction);
    };

    const onAbort = () => {
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), options.killGraceMs ?? ABORT_KILL_GRACE_MS);
    };
    signal.addEventListener('abort', onAbort, { once: true });

    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      if (killTimer) clearTimeout(killTimer);
      outcome();
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      const lines = (stdoutRest + chunk).split('\n');
      stdoutRest = lines.pop() ?? '';
      for (const line of lines) onLine(line.replace(/\r$/, ''));
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_TAIL_BYTES);
    });

    child.on('error', (error) => {
      finish(() =>
        signal.aborted
          ? reject(new DownloadCancelledError())
          : resolve({ exitCode: null, stderr: `${stderr}\n${error.message}`, factsLine: null }),
      );
    });
    child.on('close', (code) => {
      if (stdoutRest) onLine(stdoutRest.replace(/\r$/, ''));
      finish(() =>
        signal.aborted
          ? reject(new DownloadCancelledError())
          : resolve({ exitCode: code, stderr, factsLine }),
      );
    });
  });
}
