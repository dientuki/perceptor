import { waitForIndexer } from './wait-for-indexer';

// This suite defends against a wait that never ends: Prowlarr can accept a connection and never
// answer, and the client has no timeout of its own, so a boot catch-up would hang forever with
// nothing run, nothing recorded and nothing logged.
describe('waitForIndexer', () => {
  const up = { configuredIndexers: 1, reachable: true };
  const down = { configuredIndexers: 0, reachable: false };

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function track(promise: Promise<boolean>) {
    const state: { value?: boolean } = {};
    void promise.then((value) => (state.value = value));
    return state;
  }

  it('checks at once and then every minute until the indexer answers', async () => {
    const status = jest
      .fn()
      .mockResolvedValueOnce(down)
      .mockResolvedValueOnce(down)
      .mockResolvedValue(up);
    const result = track(waitForIndexer({ status }));

    await jest.advanceTimersByTimeAsync(0);
    expect(status).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(120_000);

    expect(result.value).toBe(true);
    expect(status).toHaveBeenCalledTimes(3);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('gives up after 10 minutes when the indexer is never reachable', async () => {
    const status = jest.fn().mockResolvedValue(down);
    const result = track(waitForIndexer({ status }));

    await jest.advanceTimersByTimeAsync(599_999);
    expect(result.value).toBeUndefined();
    await jest.advanceTimersByTimeAsync(1);

    expect(result.value).toBe(false);
    expect(status).toHaveBeenCalledTimes(11);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does not let a hanging check hold the wait past its limit', async () => {
    const status = jest.fn().mockReturnValue(new Promise(() => {}));
    const result = track(waitForIndexer({ status }));

    await jest.advanceTimersByTimeAsync(614_999);
    expect(result.value).toBeUndefined();
    await jest.advanceTimersByTimeAsync(1);

    expect(result.value).toBe(false);
    expect(status).toHaveBeenCalledTimes(11);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('stops on abort and leaves no timer behind', async () => {
    const status = jest.fn().mockResolvedValue(down);
    const controller = new AbortController();
    const result = track(
      waitForIndexer({ status }, { signal: controller.signal }),
    );

    await jest.advanceTimersByTimeAsync(30_000);
    controller.abort();
    await jest.advanceTimersByTimeAsync(0);

    expect(result.value).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });
});
