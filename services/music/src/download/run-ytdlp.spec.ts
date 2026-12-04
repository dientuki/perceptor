// Defends against a cancelled download that keeps running. When the user deletes a track mid
// download, an abort that does not reach the yt-dlp process leaves it writing into a folder api is
// removing, and a cancellation that resolves like an ordinary exit makes the job report an outcome
// nobody asked for.

import { describe, expect, it } from 'vitest';
import { DownloadCancelledError, parseProgressLine, runYtDlp } from './run-ytdlp';
import { FACTS_PREFIX, PROGRESS_PREFIX } from './ytdlp-args';

function node(script: string): [string, string[]] {
  return [process.execPath, ['-e', script]];
}

describe('parseProgressLine', () => {
  it('reads the fraction from the exact total, else the estimate', () => {
    expect(parseProgressLine(`${PROGRESS_PREFIX}500|1000|NA`)).toBe(0.5);
    expect(parseProgressLine(`${PROGRESS_PREFIX}250|NA|1000.0`)).toBe(0.25);
  });

  it('ignores lines it cannot read', () => {
    expect(parseProgressLine(`${PROGRESS_PREFIX}NA|NA|NA`)).toBeNull();
    expect(parseProgressLine('[download] 50%')).toBeNull();
  });
});

describe('runYtDlp', () => {
  it('reports progress and returns the facts line, exit code and stderr', async () => {
    const [command, args] = node(
      `console.log(${JSON.stringify(`${PROGRESS_PREFIX}1|4|NA`)});` +
        `console.log(${JSON.stringify(`${FACTS_PREFIX}/d/1.webm|webm|opus|130|200`)});` +
        `console.error('WARNING: something');`,
    );
    const progress: number[] = [];
    const outcome = await runYtDlp(args, {
      command,
      signal: new AbortController().signal,
      onProgress: (p) => progress.push(p),
    });
    expect(progress).toEqual([0.25]);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.factsLine).toBe(`${FACTS_PREFIX}/d/1.webm|webm|opus|130|200`);
    expect(outcome.stderr).toContain('WARNING: something');
  });

  it('kills the process and rejects as cancelled on abort', async () => {
    const [command, args] = node('setInterval(() => {}, 1000)');
    const controller = new AbortController();
    const running = runYtDlp(args, { command, signal: controller.signal, killGraceMs: 200 });
    setTimeout(() => controller.abort(), 100);
    await expect(running).rejects.toBeInstanceOf(DownloadCancelledError);
  });

  it('escalates to SIGKILL when the process ignores SIGTERM', async () => {
    const [command, args] = node("process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)");
    const controller = new AbortController();
    const running = runYtDlp(args, { command, signal: controller.signal, killGraceMs: 200 });
    setTimeout(() => controller.abort(), 300);
    await expect(running).rejects.toBeInstanceOf(DownloadCancelledError);
  });

  it('resolves a missing binary as a failure to classify, not a crash', async () => {
    const outcome = await runYtDlp([], { command: '/nonexistent/yt-dlp', signal: new AbortController().signal });
    expect(outcome.exitCode).toBeNull();
    expect(outcome.stderr).toContain('ENOENT');
  });
});
