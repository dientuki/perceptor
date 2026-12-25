// A cue lost or merged while reading the file is a line missing from the translated
// track, and nothing downstream can notice: the answer check counts the texts it was given, not the
// cues the file had.
import { parseSrt, serializeSrt } from './srt-cues';

const CANONICAL =
  '1\n00:00:01,000 --> 00:00:02,000\nHola\n\n' +
  '2\n00:00:03,000 --> 00:00:04,000\n- ¿Qué?\n- Nada.\n\n' +
  '3\n00:00:05,000 --> 00:00:06,000\n\n' +
  '4\n00:00:07,000 --> 00:00:08,000 X1:0 X2:10\n1984\n\n';

describe('parseSrt / serializeSrt', () => {
  it('writes back a canonical file byte for byte', () => {
    expect(serializeSrt(parseSrt(CANONICAL))).toBe(CANONICAL);
  });

  it('keeps numbers, timing lines, multi-line cues, empty cues and numeric text', () => {
    const cues = parseSrt(CANONICAL);

    expect(cues.map((cue) => cue.number)).toEqual(['1', '2', '3', '4']);
    expect(cues.map((cue) => cue.lines)).toEqual([
      ['Hola'],
      ['- ¿Qué?', '- Nada.'],
      [],
      ['1984'],
    ]);
    expect(cues[3].timing).toBe('00:00:07,000 --> 00:00:08,000 X1:0 X2:10');
  });

  it('reads a BOM, CRLF and extra blank lines as the same cues', () => {
    const messy =
      '\uFEFF' + CANONICAL.replace(/\n\n/g, '\n\n\n').replace(/\n/g, '\r\n');

    expect(parseSrt(messy)).toEqual(parseSrt(CANONICAL));
  });

  it('keeps a blank line inside a cue text', () => {
    const [cue] = parseSrt('1\n00:00:01,000 --> 00:00:02,000\nA\n\nB\n');

    expect(cue.lines).toEqual(['A', '', 'B']);
  });

  it('finds no cue in something that is not an SRT', () => {
    expect(parseSrt('<html>not a subtitle</html>')).toEqual([]);
  });
});
