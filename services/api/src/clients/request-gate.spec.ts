import { RequestGate } from './request-gate';

// This suite exists because a gate that lets one request too many through, or
// forgets a Retry-After, fails nowhere in api: iTunes or Discogs answers 429,
// the source drops out of searches and discography fetches, and albums are
// simply missing (Spec 140, NFR-1).
describe('RequestGate', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: 0 });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function starts(gate: RequestGate, count: number): number[] {
    const seen: number[] = [];
    for (let i = 0; i < count; i++)
      void gate.wait().then(() => seen.push(Date.now()));
    return seen;
  }

  it('starts up to the limit at once, then holds the next ones until the window slides', async () => {
    const gate = new RequestGate(2, 1000);
    const seen = starts(gate, 5);

    await jest.advanceTimersByTimeAsync(5000);

    expect(seen).toEqual([0, 0, 1000, 1000, 2000]);
  });

  it('counts the window from each start, not from fixed periods', async () => {
    const gate = new RequestGate(2, 1000);
    await gate.wait();
    await jest.advanceTimersByTimeAsync(900);
    await gate.wait();

    const seen = starts(gate, 2);
    await jest.advanceTimersByTimeAsync(2000);

    expect(seen).toEqual([1000, 1900]);
  });

  it('holds every start until a pause is over, including one already waiting', async () => {
    const gate = new RequestGate(1, 1000);
    await gate.wait();
    const seen = starts(gate, 1);
    await jest.advanceTimersByTimeAsync(500);

    gate.pause(3000);
    await jest.advanceTimersByTimeAsync(5000);

    expect(seen).toEqual([3500]);
  });

  it('never shortens a longer pause with a later, shorter one', async () => {
    const gate = new RequestGate(5, 1000);
    gate.pause(3000);
    gate.pause(100);

    const seen = starts(gate, 1);
    await jest.advanceTimersByTimeAsync(5000);

    expect(seen).toEqual([3000]);
  });

  it('lets a foreground request overtake the background ones already queued', async () => {
    const gate = new RequestGate(1, 1000);
    await gate.wait();
    const order: string[] = [];
    void gate.wait('background').then(() => order.push('background 1'));
    void gate.wait('background').then(() => order.push('background 2'));
    void gate.wait().then(() => order.push('foreground'));

    await jest.advanceTimersByTimeAsync(5000);

    expect(order).toEqual(['foreground', 'background 1', 'background 2']);
  });

  it('keeps part of the window free of background starts, so a search starts at once', async () => {
    const gate = new RequestGate(4, 1000);
    const background: number[] = [];
    for (let i = 0; i < 6; i++)
      void gate.wait('background').then(() => background.push(Date.now()));
    await jest.advanceTimersByTimeAsync(10);

    const foreground = starts(gate, 2);
    await jest.advanceTimersByTimeAsync(5000);

    expect(foreground).toEqual([10, 10]);
    expect(background).toEqual([0, 0, 1000, 1000, 2000, 2000]);
  });

  it('holds background starts during a pause as well', async () => {
    const gate = new RequestGate(4, 1000);
    gate.pause(3000);
    const seen: number[] = [];
    void gate.wait('background').then(() => seen.push(Date.now()));

    await jest.advanceTimersByTimeAsync(5000);

    expect(seen).toEqual([3000]);
  });
});
