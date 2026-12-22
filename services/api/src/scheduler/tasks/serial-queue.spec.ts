import { SerialQueue } from './serial-queue';

// This suite defends against two silent failures: a sweep and a single-title search running at
// once attach the same title twice, and one rejected run that poisons the queue leaves every later
// sweep waiting forever with nothing logged.
describe('SerialQueue', () => {
  it('starts a run only after the previous one settled', async () => {
    const queue = new SerialQueue();
    const events: string[] = [];
    let release!: () => void;

    const first = queue.run(async () => {
      events.push('first:start');
      await new Promise<void>((resolve) => (release = resolve));
      events.push('first:end');
      return 1;
    });
    const second = queue.run(async () => {
      events.push('second:start');
      return 2;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(events).toEqual(['first:start']);

    release();
    await expect(first).resolves.toBe(1);
    await expect(second).resolves.toBe(2);
    expect(events).toEqual(['first:start', 'first:end', 'second:start']);
  });

  it('runs the next one after a rejection, which reaches only its own caller', async () => {
    const queue = new SerialQueue();

    const failed = queue.run(() => Promise.reject(new Error('boom')));
    const next = queue.run(async () => 'ran');

    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ran');
  });
});
