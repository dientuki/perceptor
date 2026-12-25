export interface SrtCue {
  number: string;
  timing: string;
  lines: string[];
}

const TIMING = /^\s*\d+:\d{2}:\d{2}[,.]\d+\s*-->\s*\d+:\d{2}:\d{2}[,.]\d+/;
const NUMBER = /^\s*\d+\s*$/;

// Spec 105, REQ-8
export function parseSrt(text: string): SrtCue[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const starts: { at: number; timingAt: number }[] = [];
  lines.forEach((line, index) => {
    if (!TIMING.test(line)) return;
    const numbered = index > 0 && NUMBER.test(lines[index - 1]);
    starts.push({ at: numbered ? index - 1 : index, timingAt: index });
  });

  return starts.map(({ at, timingAt }, index) => {
    const end = starts[index + 1]?.at ?? lines.length;
    const body = lines.slice(timingAt + 1, end);
    while (body.length > 0 && body[body.length - 1].trim() === '') body.pop();
    return {
      number: at === timingAt ? '' : lines[at],
      timing: lines[timingAt],
      lines: body,
    };
  });
}

export function serializeSrt(cues: SrtCue[]): string {
  return cues
    .map(
      ({ number, timing, lines }) =>
        [...(number ? [number] : []), timing, ...lines].join('\n') + '\n\n',
    )
    .join('');
}
