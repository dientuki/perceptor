// A model that merges, drops or renumbers one text shifts every later line under
// the wrong cue, and nothing errors. The check on the answer and the halving are the only defence.
import { checkAnswer, isSuspicious, translateArray } from './translate-texts';
import type { TranslateCall } from './translate-texts';

const answer = (items: [number, string][]) =>
  JSON.stringify(items.map(([n, t]) => ({ n, t })));
const echo = (texts: string[]) =>
  answer(texts.map((t, i) => [i + 1, t.toUpperCase()]));

describe('checkAnswer', () => {
  it('returns the texts of a complete answer', () => {
    expect(
      checkAnswer(
        answer([
          [1, ' a '],
          [2, 'b'],
        ]),
        2,
      ),
    ).toEqual(['a', 'b']);
  });

  it.each([
    ['a missing item', answer([[1, 'a']])],
    [
      'an extra item',
      answer([
        [1, 'a'],
        [2, 'b'],
        [3, 'c'],
      ]),
    ],
    [
      'swapped items',
      answer([
        [2, 'b'],
        [1, 'a'],
      ]),
    ],
    [
      'a repeated number',
      answer([
        [1, 'a'],
        [1, 'b'],
      ]),
    ],
    [
      'an empty text',
      answer([
        [1, 'a'],
        [2, '  '],
      ]),
    ],
    ['a number sent as text', '[{"n":"1","t":"a"},{"n":2,"t":"b"}]'],
    ['a null item', '[null,{"n":2,"t":"b"}]'],
    ['an object', '{"n":1,"t":"a"}'],
    ['broken JSON', '[{"n":1,'],
  ])('rejects %s', (_, raw) => {
    expect(checkAnswer(raw, 2)).toBeNull();
  });
});

describe('translateArray', () => {
  const texts = Array.from({ length: 30 }, (_, i) => `t${i}`);

  const recording = (
    reply: (texts: string[]) => { answer: string; cut?: boolean },
  ) => {
    const calls: string[][] = [];
    const call: TranslateCall = (batch) => {
      calls.push(batch);
      const { answer: raw, cut = false } = reply(batch);
      return Promise.resolve({ answer: raw, cut });
    };
    return { calls, call };
  };

  const noRepeat = (calls: string[][]) =>
    expect(new Set(calls.map((c) => JSON.stringify(c))).size).toBe(
      calls.length,
    );

  it('halves a bad array until the good halves pass, keeping order', async () => {
    const { calls, call } = recording((batch) => ({
      answer: batch.length > 8 ? '[]' : echo(batch),
    }));

    await expect(translateArray(call, texts)).resolves.toEqual(
      texts.map((t) => t.toUpperCase()),
    );
    expect(calls.map((c) => c.length)).toEqual([30, 15, 8, 7, 15, 8, 7]);
    noRepeat(calls);
  });

  it('treats a cut answer as invalid even when it parses', async () => {
    const { calls, call } = recording((batch) => ({
      answer: echo(batch),
      cut: batch.length > 1,
    }));

    await expect(translateArray(call, ['a', 'b'])).resolves.toEqual(['A', 'B']);
    expect(calls).toEqual([['a', 'b'], ['a'], ['b']]);
  });

  it('fails with invalid_response when a single text stays invalid', async () => {
    const { calls, call } = recording((batch) => ({
      answer: batch.includes('t5') ? '[]' : echo(batch),
    }));

    await expect(translateArray(call, texts)).rejects.toMatchObject({
      key: 'error.subtitleTranslation.invalid_response',
    });
    expect(calls[calls.length - 1]).toEqual(['t5']);
    noRepeat(calls);
  });

  it('isolates a suspicious text and keeps its source instead of failing', async () => {
    const { calls, call } = recording((batch) => ({
      answer: answer(
        batch.map((text, i) => [
          i + 1,
          text === 't5' ? 'Entrá a www.example.com' : text.toUpperCase(),
        ]),
      ),
    }));
    const kept = jest.fn();

    await expect(translateArray(call, texts, kept)).resolves.toEqual(
      texts.map((t) => (t === 't5' ? t : t.toUpperCase())),
    );
    expect(kept).toHaveBeenCalledTimes(1);
    noRepeat(calls);
  });
});

describe('isSuspicious', () => {
  it.each([
    ['No.', 'x'.repeat(67)],
    ['Hola', 'Mirá https://example.com'],
    ['Hola', 'Subtítulos de ejemplo.org'],
  ])('flags %j -> %j', (source, text) => {
    expect(isSuspicious(source, text)).toBe(true);
  });

  it.each([
    ['No.', 'De ninguna manera, no pienso hacer eso.'],
    ['Subtítulos: www.example.com', 'Subtítulos por www.example.com'],
    ['Espera.Come algo.', 'Esperá.Comé algo.'],
    ['Vale.', 'Está bien...'],
  ])('accepts %j -> %j', (source, text) => {
    expect(isSuspicious(source, text)).toBe(false);
  });
});
