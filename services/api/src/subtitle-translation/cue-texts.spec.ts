// This is the step that can ruin a subtitle without any error: a dialogue collapsed
// into one line, a position or italics tag lost, a literal "<3" eaten as a tag, a timing moved, or a
// text put back under another cue. The model is replaced by the identity or by a marker so that only
// this code is under test.
import { rebuild, toArrays, toTexts } from './cue-texts';
import { parseSrt, serializeSrt, SrtCue } from './srt-cues';

const SRT =
  '1\n00:00:01,000 --> 00:00:02,000\n{\\an8}<i>Arriba</i>\n\n' +
  '2\n00:00:03,000 --> 00:00:04,000\n- ¿Vienes?\n- <b>No.</b>\n\n' +
  '3\n00:00:05,000 --> 00:00:06,000\n<i>Una línea\ny otra <3</i>\n\n' +
  '4\n00:00:07,000 --> 00:00:08,000\n\n' +
  '5\n00:00:09,000 --> 00:00:10,000\n<font color="#fff">Te  quiero</font>\n\n';

const sent = (cues: SrtCue[]) => toTexts(cues).flatMap((unit) => unit.texts);
const cue = (lines: string[], i = 0): SrtCue => ({
  number: String(i + 1),
  timing: '00:00:01,000 --> 00:00:02,000',
  lines,
});

describe('toTexts', () => {
  it('sends clean texts, one per dialogue line, and none for an empty cue', () => {
    expect(sent(parseSrt(SRT))).toEqual([
      'Arriba',
      '- ¿Vienes?',
      '- No.',
      'Una línea y otra <3',
      'Te quiero',
    ]);
  });

  it('does not read a single dashed line as a dialogue', () => {
    expect(toTexts([cue(['Bueno,', '- dijo él'])])[0].texts).toEqual([
      'Bueno, - dijo él',
    ]);
  });
});

describe('rebuild', () => {
  it('is byte-identical when every text comes back unchanged', () => {
    const cues = parseSrt(SRT);

    expect(serializeSrt(rebuild(cues, sent(cues)))).toBe(SRT);
  });

  it('keeps numbers and timings and restores italics, position and speaker lines', () => {
    const cues = parseSrt(SRT);
    const out = rebuild(
      cues,
      sent(cues).map((text) => `${text} X`),
    );

    expect(out.map(({ number, timing }) => [number, timing])).toEqual(
      cues.map(({ number, timing }) => [number, timing]),
    );
    expect(out.map((c) => c.lines)).toEqual([
      ['{\\an8}<i>Arriba X</i>'],
      ['- ¿Vienes? X', '- No. X'],
      ['<i>Una línea', 'y otra <3 X</i>'],
      [],
      ['Te quiero X'],
    ]);
  });

  it('breaks a long single line in two and leaves a short one alone', () => {
    const long = 'Esta frase es bastante larga y no entra en una sola línea';
    const out = rebuild([cue(['a']), cue(['b'], 1)], [long, 'corta']);

    expect(out[0].lines).toHaveLength(2);
    expect(out[0].lines.join(' ')).toBe(long);
    expect(out[1].lines).toEqual(['corta']);
  });

  it('treats a changed space only as unchanged', () => {
    const cues = [cue(['<i>Hola</i>  amigo'])];

    expect(rebuild(cues, ['Hola   amigo '])[0]).toBe(cues[0]);
  });

  it('refuses a different number of texts than it sent', () => {
    expect(() => rebuild([cue(['a'])], ['a', 'b'])).toThrow();
  });
});

describe('toArrays', () => {
  it('never goes over 30 texts and never cuts a dialogue', () => {
    const cues = [
      ...Array.from({ length: 29 }, (_, i) => cue([`t${i}`], i)),
      cue(['- a', '- b'], 29),
      cue([], 30),
      ...Array.from({ length: 31 }, (_, i) => cue([`u${i}`], 31 + i)),
    ];
    const arrays = toArrays(cues);

    expect(arrays.map((a) => a.texts.length)).toEqual([29, 30, 3]);
    expect(arrays[1].texts.slice(0, 2)).toEqual(['- a', '- b']);
    expect(arrays.map((a) => a.cuesDoneAfter)).toEqual([29, 59, 62]);
    expect(arrays.flatMap((a) => a.texts)).toEqual(sent(cues));
  });

  it('makes no array for a file with no text', () => {
    expect(toArrays([cue([])])).toEqual([]);
  });
});
