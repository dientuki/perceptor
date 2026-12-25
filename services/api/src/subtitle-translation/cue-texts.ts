import { MAX_LINE_CHARS, MAX_TEXTS } from './constants';
import { breakLine } from './line-break';
import { SrtCue } from './srt-cues';

export interface CueTexts {
  texts: string[];
  dialogue: boolean;
  lineCount: number;
  position: string;
  italic: boolean;
}

export interface TextArray {
  texts: string[];
  cuesDoneAfter: number;
}

const TAGS = /<\/?(?:b|i|u|s)\s*>|<font\b[^>]*>|<\/font\s*>|\{\\[^}]*\}/gi;
const DASH = /^[-–—]/;
const LEADING_POSITION = /^(?:\s|<[^>]*>)*(\{\\an\d\})/i;
const WHOLE_ITALIC = /^<i>(?:(?!<\/i>)[\s\S])*<\/i>$/i;

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

function isItalic(lines: string[]): boolean {
  const bare = lines
    .map((line) => line.replace(/\{\\[^}]*\}/g, '').trim())
    .filter((line) => line !== '');
  if (bare.length === 0) return false;
  return (
    WHOLE_ITALIC.test(bare.join('\n')) ||
    bare.every((line) => WHOLE_ITALIC.test(line))
  );
}

// Spec 105, REQ-8
export function toTexts(cues: SrtCue[]): CueTexts[] {
  return cues.map(({ lines }) => {
    const plain = lines
      .map((line) => collapse(line.replace(TAGS, '')))
      .filter((line) => line !== '');
    const dialogue =
      plain.length >= 2 && plain.every((line) => DASH.test(line));
    return {
      texts: dialogue || plain.length === 0 ? plain : [plain.join(' ')],
      dialogue,
      lineCount: plain.length,
      position: LEADING_POSITION.exec(lines.join('\n'))?.[1] ?? '',
      italic: isItalic(lines),
    };
  });
}

// Spec 105, REQ-8 REQ-10
export function toArrays(cues: SrtCue[]): TextArray[] {
  const arrays: TextArray[] = [];
  let current: string[] = [];
  const close = (cuesDoneAfter: number) => {
    arrays.push({ texts: current, cuesDoneAfter });
    current = [];
  };

  toTexts(cues).forEach(({ texts }, index) => {
    if (current.length > 0 && current.length + texts.length > MAX_TEXTS) {
      close(index);
    }
    for (const text of texts) {
      if (current.length === MAX_TEXTS) close(index);
      current.push(text);
    }
  });
  if (current.length > 0) close(cues.length);
  return arrays;
}

// Spec 105, REQ-8
export function rebuild(cues: SrtCue[], translated: string[]): SrtCue[] {
  let next = 0;
  const units = toTexts(cues);
  const rebuilt = cues.map((cue, index) => {
    const unit = units[index];
    const answers = translated.slice(next, next + unit.texts.length);
    next += unit.texts.length;
    const texts = answers.map(collapse);
    if (texts.every((text, i) => text === unit.texts[i])) return cue;

    let lines = texts;
    if (!unit.dialogue) {
      const [text] = texts;
      lines =
        unit.lineCount >= 2 || text.length > MAX_LINE_CHARS
          ? breakLine(text)
          : [text];
    }
    lines = [...lines];
    if (unit.italic) {
      lines[0] = `<i>${lines[0]}`;
      lines[lines.length - 1] = `${lines[lines.length - 1]}</i>`;
    }
    lines[0] = `${unit.position}${lines[0]}`;
    return { ...cue, lines };
  });

  if (next !== translated.length) {
    throw new Error('translated texts do not match the cues');
  }
  return rebuilt;
}
