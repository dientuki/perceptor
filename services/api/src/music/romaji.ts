import { toHiragana, toRomaji as kanaToLatin } from 'wanakana';
import type { IpadicFeatures, Tokenizer } from 'kuromoji';

export type RomajiKind = 'title' | 'artist';

interface Word {
  romaji: string;
  particle: boolean;
}

const JAPANESE_RUN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]+/u;
const FINAL_PARTICLES = new Set(['に', 'と', 'で']);
// Spec 169, REQ-3
const PARTICLE_ROMAJI: Record<string, string> = {
  が: 'ga',
  は: 'wa',
  へ: 'he',
  も: 'mo',
  よ: 'yo',
  の: 'no',
  を: 'wo',
  に: 'ni',
  だけ: 'dake',
  より: 'yori',
};
const HAN = /\p{Script=Han}/u;
const CONTENT_POS = new Set(['名詞', '動詞', '形容詞', '副詞', '連体詞']);
// Spec 169, REQ-3
const COMPLETE_POS = new Set(['動詞', '形容詞', '助動詞', '副詞', '連体詞']);

function kanaLength(text: string): number {
  return [...text].length;
}

// Spec 169, REQ-3
function kanaToRomaji(kana: string): string {
  const hiragana = toHiragana(kana, {
    passRomaji: true,
    convertLongVowelMark: false,
  }).replace(
    /(.)ー/g,
    (_, previous: string) =>
      previous + toHiragana(kanaToLatin(previous).slice(-1)),
  );
  return kanaToLatin(hiragana).replace(/n'/g, 'n');
}

function capitalize(text: string): string {
  return text.replace(/^[a-z]/, (c) => c.toUpperCase());
}

function reading(token: { surface_form: string; reading?: string }): string {
  const read = token.reading;
  return read && read !== '*'
    ? toHiragana(read, { convertLongVowelMark: false })
    : token.surface_form;
}

// Spec 169, REQ-3
function titleWords(
  piece: string,
  tokenize: Tokenizer,
  hasPrior: boolean,
): Word[] {
  const words: Word[] = [];
  const input = toHiragana(piece, { passRomaji: true });
  const tokens = tokenize.tokenize(input);
  const original = toHiragana(piece, {
    passRomaji: true,
    convertLongVowelMark: false,
  });
  const kanaOf = (token: IpadicFeatures) => {
    const read = reading(token);
    const start = token.word_position - 1;
    const end = start + token.surface_form.length;
    const slice = original.slice(start, end);
    return slice.includes('ー') && input.slice(start, end) === toHiragana(read)
      ? slice
      : read;
  };
  let current = '';
  const flush = () => {
    if (current) words.push({ romaji: kanaToRomaji(current), particle: false });
    current = '';
  };
  let skip = false;
  tokens.forEach((token, index) => {
    if (skip) {
      skip = false;
      return;
    }
    const surface = token.surface_form;
    const last = index === tokens.length - 1;
    const kana = kanaOf(token);
    if (surface === 'な' && current && token.pos !== '助詞') {
      flush();
      words.push({ romaji: 'na', particle: true });
      return;
    }
    if (
      surface === 'で' &&
      tokens[index + 1]?.surface_form === 'も' &&
      (current || hasPrior)
    ) {
      flush();
      words.push({ romaji: 'demo', particle: true });
      skip = true;
      return;
    }
    if (
      token.pos === '助詞' &&
      (current || hasPrior || words.length > 0) &&
      PARTICLE_ROMAJI[surface]
    ) {
      flush();
      words.push({ romaji: PARTICLE_ROMAJI[surface], particle: true });
      return;
    }
    if (token.pos === '助詞' && current) {
      if (last && FINAL_PARTICLES.has(surface)) {
        flush();
        words.push({ romaji: kanaToRomaji(surface), particle: true });
        return;
      }
      if (surface === 'と' && !last) {
        flush();
        words.push({ romaji: 'to', particle: true });
        return;
      }
    }
    const previous = tokens[index - 1];
    const afterComplete =
      previous !== undefined &&
      COMPLETE_POS.has(previous.pos) &&
      (HAN.test(previous.surface_form) || HAN.test(surface));
    const startable =
      CONTENT_POS.has(token.pos) &&
      (token.pos_detail_1 !== '接尾' ||
        (afterComplete && token.pos === '名詞')) &&
      token.word_type === 'KNOWN';
    const content = startable && token.pos_detail_1 !== '非自立';
    if (
      current &&
      ((content &&
        kanaLength(kana) >= 2 &&
        (kanaLength(current) >= 3 || afterComplete)) ||
        (startable &&
          afterComplete &&
          previous.pos === '連体詞' &&
          token.pos === '名詞'))
    ) {
      flush();
    } else if (current.endsWith('ー') && token.pos_detail_1 === '接尾') {
      flush();
    }
    current += kana;
  });
  flush();
  return words;
}

const KATAKANA_ONLY = /^[\p{Script=Katakana}ー]{3,}$/u;
const TRAILING_PARTICLES = new Set(['で', 'に', 'と']);
const PAST_AUXILIARIES = new Set(['た', 'だ', 'ない']);

function isContentToken(token: IpadicFeatures): boolean {
  return (
    token.word_type === 'KNOWN' &&
    CONTENT_POS.has(token.pos) &&
    token.pos_detail_1 !== '非自立' &&
    token.pos_detail_1 !== '接尾'
  );
}

// Spec 169, REQ-3
function leadingWordLength(
  hiragana: string,
  tokenize: Tokenizer,
): { length: number; particle: boolean } | null {
  for (let length = hiragana.length - 2; length >= 2; length -= 1) {
    const tokens = tokenize.tokenize(hiragana.slice(0, length));
    const [head, tail] = tokens;
    const single =
      tokens.length === 1 &&
      length >= 3 &&
      isContentToken(head) &&
      head.pos_detail_1 !== '固有名詞';
    const inflected =
      tokens.length === 2 &&
      head.pos === '動詞' &&
      head.word_type === 'KNOWN' &&
      tail.pos === '助動詞' &&
      PAST_AUXILIARIES.has(tail.surface_form);
    if (!single && !inflected) continue;
    const next = tokenize.tokenize(hiragana.slice(length))[0];
    if (
      next.pos === '接頭詞' ||
      next.pos_detail_1 === '接尾' ||
      next.surface_form in PARTICLE_ROMAJI ||
      next.surface_form === 'な'
    ) {
      continue;
    }
    return { length, particle: false };
  }
  return null;
}

// Spec 169, REQ-3
function katakanaWords(piece: string, tokenize: Tokenizer): Word[] | null {
  const input = toHiragana(piece, { passRomaji: true });
  const original = toHiragana(piece, {
    passRomaji: true,
    convertLongVowelMark: false,
  });
  const words: Word[] = [];
  let cursor = 0;
  let split = false;
  while (input.length - cursor >= 4) {
    const lead = leadingWordLength(input.slice(cursor), tokenize);
    if (!lead) break;
    words.push({
      romaji: kanaToRomaji(original.slice(cursor, cursor + lead.length)),
      particle: false,
    });
    cursor += lead.length;
    split = true;
  }
  let rest = original.slice(cursor);
  const restInput = input.slice(cursor);
  const last = restInput.slice(-1);
  if (TRAILING_PARTICLES.has(last) && restInput.length >= 3) {
    const stem = tokenize.tokenize(restInput.slice(0, -1));
    if (stem.length === 1 && isContentToken(stem[0])) {
      words.push({
        romaji: kanaToRomaji(rest.slice(0, -1)),
        particle: false,
      });
      rest = last;
      words.push({ romaji: kanaToRomaji(rest), particle: true });
      return words;
    }
  }
  if (!split) return null;
  words.push({ romaji: kanaToRomaji(rest), particle: false });
  return words;
}

function artistWords(piece: string, tokenize: Tokenizer): Word[] {
  return tokenize.tokenize(piece).map((token) => ({
    romaji: kanaToRomaji(reading(token)),
    particle: false,
  }));
}

function runWords(
  run: string,
  kind: RomajiKind,
  tokenize: Tokenizer,
  hasPrior: boolean,
): Word[] {
  const words: Word[] = [];
  const pieces =
    kind === 'title'
      ? run
          .split(/(ノ|ヲ)/)
          .flatMap((part) =>
            part.split(/(?<=[\p{Script=Katakana}ー])(?=[がはへもよ])/u),
          )
          // Spec 169, REQ-3
          .flatMap((part) =>
            part.split(
              /(?<=\p{Script=Hiragana})(?=\p{Script=Katakana}[\p{Script=Katakana}ー])/u,
            ),
          )
          .filter(Boolean)
      : run.split(/(ノ|ヲ|の|を)/).filter(Boolean);
  for (const piece of pieces) {
    if (kind === 'title' && piece === 'ノ') {
      words.push({ romaji: 'no', particle: true });
    } else if (kind === 'title' && piece === 'ヲ') {
      words.push({ romaji: 'wo', particle: true });
    } else if (
      kind === 'title' &&
      KATAKANA_ONLY.test(piece) &&
      katakanaWords(piece, tokenize)
    ) {
      words.push(...(katakanaWords(piece, tokenize) as Word[]));
    } else {
      words.push(
        ...(kind === 'title'
          ? titleWords(piece, tokenize, hasPrior || words.length > 0)
          : artistWords(piece, tokenize)),
      );
    }
  }
  return words;
}

// Spec 169, REQ-3
function spacePunctuation(text: string): string {
  return text.replace(/、\s*/g, ', ').replace(/。\s*/g, '. ');
}

// Spec 169, REQ-3
export function toRomaji(
  text: string,
  kind: RomajiKind,
  tokenize: Tokenizer,
): string {
  const pattern = new RegExp(JAPANESE_RUN.source, 'gu');
  let result = '';
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    let gap = spacePunctuation(text.slice(cursor, match.index));
    if (cursor > 0 && /^[A-Za-z0-9]/.test(gap)) gap = ` ${gap}`;
    if (/[A-Za-z0-9]$/.test(gap)) gap = `${gap} `;
    result += cursor > 0 && /[!?！？]$/.test(gap) ? `${gap} ` : gap;
    const afterLatin = /[A-Za-z0-9]$/.test(text.slice(0, match.index));
    result += runWords(match[0], kind, tokenize, afterLatin)
      .map((word, i) =>
        word.particle && (i > 0 || afterLatin)
          ? word.romaji
          : capitalize(word.romaji),
      )
      .join(' ');
    cursor = match.index + match[0].length;
  }
  const tail = spacePunctuation(text.slice(cursor));
  return (
    result + (cursor > 0 && /^[A-Za-z0-9]/.test(tail) ? ` ${tail}` : tail)
  ).replace(/(?<=[,.]) $/, '');
}
