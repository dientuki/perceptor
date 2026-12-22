import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { spawnMock } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
}));

vi.mock('node:child_process', () => ({
  spawn: (...args: unknown[]) => spawnMock(...args),
}));

vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn().mockResolvedValue(undefined),
  rm: vi.fn().mockResolvedValue(undefined),
  rename: vi.fn().mockResolvedValue(undefined),
  stat: vi.fn().mockResolvedValue({}),
}));

import { rename, rm } from 'node:fs/promises';
import { EncodeCancelledError } from '../encode/cancellation';
import { buildMergeArgs, parseFirstVideoTrackId, runFfmpeg } from './runner';

class FakeChild extends EventEmitter {
  killed = false;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill = vi.fn((_signal?: string) => {
    this.killed = true;
    return true;
  });
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// Defends against Docker's shutdown signal being silently ignored: Docker
// sends SIGTERM on `docker compose stop`/`restart`, never SIGINT, so a
// runner that only listens for SIGINT leaves the FFmpeg child process alive
// after its own container has already exited — a core burns indefinitely
// with the job gone from the queue and no error in any log (the orphaned
// `ffmpeg`/`mkvmerge` this used to leave behind). Both signals must be
// registered, and each one must kill whichever child is currently running.
describe('runFfmpeg — shutdown signal handling', () => {
  afterEach(() => {
    process.removeAllListeners('SIGTERM');
    process.removeAllListeners('SIGINT');
    spawnMock.mockReset();
  });

  it('registers a handler for both SIGTERM and SIGINT', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);

    const beforeTerm = process.listenerCount('SIGTERM');
    const beforeInt = process.listenerCount('SIGINT');

    const signal = new AbortController().signal;
    void runFfmpeg(['-i', 'in.mkv'], '/tmp/in.working.mkv', '/tmp/out.part.mkv', '/tmp/out.mkv', 100, vi.fn(), signal);
    await flush();

    expect(process.listenerCount('SIGTERM')).toBe(beforeTerm + 1);
    expect(process.listenerCount('SIGINT')).toBe(beforeInt + 1);
  });

  it('kills the active ffmpeg child on SIGTERM', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);

    const signal = new AbortController().signal;
    void runFfmpeg(['-i', 'in.mkv'], '/tmp/in.working.mkv', '/tmp/out.part.mkv', '/tmp/out.mkv', 100, vi.fn(), signal);
    await flush();

    process.emit('SIGTERM' as any);

    expect(child.kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('kills the active ffmpeg child on SIGINT', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);

    const signal = new AbortController().signal;
    void runFfmpeg(['-i', 'in.mkv'], '/tmp/in.working.mkv', '/tmp/out.part.mkv', '/tmp/out.mkv', 100, vi.fn(), signal);
    await flush();

    process.emit('SIGINT' as any);

    expect(child.kill).toHaveBeenCalledWith('SIGTERM');
  });
});

// Spec 123, REQ-4 REQ-5
describe('mkvmerge tag arguments', () => {
  it('writes global and video tags with the video track id', () => {
    expect(buildMergeArgs('/o.part', '/w.mkv', '/g.xml', { tid: 2, path: '/v.xml' })).toEqual([
      '-o', '/o.part', '--no-global-tags', '--global-tags', '/g.xml', '--tags', '2:/v.xml', '/w.mkv',
    ]);
  });

  it('omits each part independently', () => {
    expect(buildMergeArgs('/o.part', '/w.mkv', null, null)).toEqual(['-o', '/o.part', '--no-global-tags', '/w.mkv']);
    expect(buildMergeArgs('/o.part', '/w.mkv', null, { tid: 0, path: '/v.xml' })).toContain('0:/v.xml');
  });

  it('picks the first video track, not track 0', () => {
    const json = JSON.stringify({ tracks: [{ id: 0, type: 'audio' }, { id: 1, type: 'video' }, { id: 2, type: 'video' }] });
    expect(parseFirstVideoTrackId(json)).toBe(1);
    expect(parseFirstVideoTrackId(JSON.stringify({ tracks: [{ id: 0, type: 'audio' }] }))).toBeNull();
  });
});

// The library file is overwritten by the final rename, so a check that runs after it, or a rejection
// that still renames, destroys the good copy and leaves the bad one reading COMPLETED.
describe('runFfmpeg — verify before the rename', () => {
  afterEach(() => {
    process.removeAllListeners('SIGTERM');
    process.removeAllListeners('SIGINT');
    spawnMock.mockReset();
    vi.mocked(rename).mockClear();
    vi.mocked(rm).mockClear();
  });

  function start(verify: (partPath: string) => Promise<void>, signal: AbortSignal): Promise<string> {
    spawnMock.mockImplementation(() => {
      const child = new FakeChild();
      setTimeout(() => child.emit('close', 0), 0);
      return child;
    });
    return runFfmpeg(['-i', 'in.mkv'], '/tmp/w.mkv', '/tmp/o.part.mkv', '/tmp/o.mkv', 100, vi.fn(), signal, undefined, verify);
  }

  it('runs verify on the .part file before renaming it', async () => {
    const verify = vi.fn(async () => {
      expect(rename).not.toHaveBeenCalled();
    });
    await start(verify, new AbortController().signal);

    expect(verify).toHaveBeenCalledWith('/tmp/o.part.mkv');
    expect(rename).toHaveBeenCalledWith('/tmp/o.part.mkv', '/tmp/o.mkv');
  });

  it('never renames a rejected output and removes both scratch files', async () => {
    const rejected = new Error('rejected');
    const run = start(async () => {
      vi.mocked(rm).mockClear();
      throw rejected;
    }, new AbortController().signal);

    await expect(run).rejects.toBe(rejected);
    expect(rename).not.toHaveBeenCalled();
    expect(rm).toHaveBeenCalledWith('/tmp/w.mkv', { force: true });
    expect(rm).toHaveBeenCalledWith('/tmp/o.part.mkv', { force: true });
  });

  it('ends as a cancellation when aborted during verify, without renaming', async () => {
    const controller = new AbortController();
    const run = start(async () => controller.abort(), controller.signal);

    await expect(run).rejects.toBeInstanceOf(EncodeCancelledError);
    expect(rename).not.toHaveBeenCalled();
  });
});
