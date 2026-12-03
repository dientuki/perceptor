import { describe, expect, it } from 'vitest';
import {
  cancelEncode,
  createCancellationRegistry,
  musicConvertCancellation,
  registerEncode,
  releaseEncode,
} from './cancellation';

// Defends the registry a cancelled encode depends on end to end (Spec 047,
// NFR-1): a message for a job not running here must be a silent no-op,
// never a thrown error that could kill the Redis subscriber (src/index.ts);
// a registered job must actually have its signal aborted, exactly once,
// even if the cancel message somehow arrives twice; and releaseEncode must
// really forget the id, so a later message that reuses a processJobId
// (BullMQ ids are not unique forever) can never abort a different job's
// signal.
describe('cancellation registry', () => {
  it('cancelling an id nobody registered returns false and throws nothing', () => {
    expect(() => {
      expect(cancelEncode(999_999)).toBe(false);
    }).not.toThrow();
  });

  it('cancelling a registered id aborts its signal and returns true', () => {
    const signal = registerEncode(1);

    expect(signal.aborted).toBe(false);
    expect(cancelEncode(1)).toBe(true);
    expect(signal.aborted).toBe(true);

    releaseEncode(1);
  });

  it('a second cancel for the same id is a no-op', () => {
    const signal = registerEncode(2);

    expect(cancelEncode(2)).toBe(true);
    expect(cancelEncode(2)).toBe(true);
    expect(signal.aborted).toBe(true);

    releaseEncode(2);
  });

  it('releaseEncode removes the entry so a reused id cannot abort a different job', () => {
    const firstSignal = registerEncode(3);
    releaseEncode(3);

    const secondSignal = registerEncode(3);

    expect(cancelEncode(3)).toBe(true);
    expect(secondSignal.aborted).toBe(true);
    expect(firstSignal.aborted).toBe(false);

    releaseEncode(3);
  });

  it('registering an id twice keeps the first controller rather than losing it', () => {
    const firstSignal = registerEncode(4);
    const secondSignal = registerEncode(4);

    expect(secondSignal).toBe(firstSignal);

    expect(cancelEncode(4)).toBe(true);
    expect(firstSignal.aborted).toBe(true);

    releaseEncode(4);
  });
});

// Spec 127, T009. Defends against an id collision between key spaces: a
// processJobId and a trackDownloadId are independent auto-increment ids, so
// the same number routinely exists in both. If the encode and music-convert
// registries shared one map, a music-convert:cancel message would abort an
// unrelated video encode (or the reverse) with no error anywhere.
describe('separate cancellation registries', () => {
  it('cancelling a music conversion does not abort an encode with the same id', () => {
    const encodeSignal = registerEncode(42);
    const musicSignal = musicConvertCancellation.register(42);

    expect(musicConvertCancellation.cancel(42)).toBe(true);
    expect(musicSignal.aborted).toBe(true);
    expect(encodeSignal.aborted).toBe(false);

    releaseEncode(42);
    musicConvertCancellation.release(42);
  });

  it('cancelling an encode does not abort a music conversion with the same id', () => {
    const encodeSignal = registerEncode(43);
    const musicSignal = musicConvertCancellation.register(43);

    expect(cancelEncode(43)).toBe(true);
    expect(encodeSignal.aborted).toBe(true);
    expect(musicSignal.aborted).toBe(false);

    releaseEncode(43);
    musicConvertCancellation.release(43);
  });

  it('an id registered only in the encode registry is unknown to the music one', () => {
    const encodeSignal = registerEncode(44);

    expect(musicConvertCancellation.cancel(44)).toBe(false);
    expect(encodeSignal.aborted).toBe(false);

    releaseEncode(44);
  });

  it('releasing an id in one registry leaves the other entry cancellable', () => {
    const encodeSignal = registerEncode(45);
    const musicSignal = musicConvertCancellation.register(45);

    musicConvertCancellation.release(45);

    expect(musicConvertCancellation.cancel(45)).toBe(false);
    expect(musicSignal.aborted).toBe(false);
    expect(cancelEncode(45)).toBe(true);
    expect(encodeSignal.aborted).toBe(true);

    releaseEncode(45);
  });

  it('each created registry owns its own key space', () => {
    const first = createCancellationRegistry('first');
    const second = createCancellationRegistry('second');
    const firstSignal = first.register(1);
    const secondSignal = second.register(1);

    expect(first.cancel(1)).toBe(true);
    expect(firstSignal.aborted).toBe(true);
    expect(secondSignal.aborted).toBe(false);
  });
});
