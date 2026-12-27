import { MAX_LINE_CHARS } from './constants';

const SENTENCE_END = /[.?!:…]["'”’»)\]]*$/;
const CLAUSE_END = /[,;]["'”’»)\]]*$/;

const FUNCTION_WORDS = new Set(
  (
    'a al an and ante as at bajo but by con contra de del desde e el en entre ' +
    'for from hacia hasta his her if in its la las le les lo los me mi mis my ' +
    'ni no nos nor o of on or our para por que se según si sin so sobre su ' +
    'sus te that the their to tras tu tus u un una unas unos with y your'
  ).split(' '),
);

function score(first: string, second: string): number {
  let value = Math.abs(first.length - second.length);
  if (SENTENCE_END.test(first)) {
    value -= 30;
  } else if (CLAUSE_END.test(first)) {
    value -= 10;
  } else {
    const last = first.slice(first.lastIndexOf(' ') + 1);
    const word = last.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
    if (FUNCTION_WORDS.has(word)) value += 12;
  }
  if (first.length > MAX_LINE_CHARS || second.length > MAX_LINE_CHARS) {
    value += 60;
  }
  return value;
}

// Spec 105, REQ-8
export function breakLine(text: string): string[] {
  const words = text.split(' ');
  let best: string[] = [text];
  let bestScore = Infinity;
  for (let i = 1; i < words.length; i++) {
    const first = words.slice(0, i).join(' ');
    const second = words.slice(i).join(' ');
    const value = score(first, second);
    if (value < bestScore) {
      bestScore = value;
      best = [first, second];
    }
  }
  return best;
}
