import { LlmError } from '@/clients/llm/errors';
import type { LlmChatAnswer } from '@/clients/llm/ollama.client';
import { ERROR_KEYS } from '@/i18n/error-keys';

export type TranslateCall = (texts: string[]) => Promise<LlmChatAnswer>;

// Spec 105, REQ-8
export function checkAnswer(raw: string, count: number): string[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== count) return null;

  const texts: string[] = [];
  for (const [index, item] of parsed.entries()) {
    const { n, t } = (item ?? {}) as { n?: unknown; t?: unknown };
    if (n !== index + 1 || typeof t !== 'string' || t.trim() === '') {
      return null;
    }
    texts.push(t.trim());
  }
  return texts;
}

const LINK =
  /https?:\/\/|\bwww\.|[\p{L}\p{N}-]\.(?:com|net|org|info|io|tv|me)(?![\p{L}\p{N}])/iu;

// Spec 105, REQ-21
export function isSuspicious(source: string, answer: string): boolean {
  return (
    answer.length > source.length * 2 + 60 ||
    (LINK.test(answer) && !LINK.test(source))
  );
}

// Spec 105, REQ-8 REQ-9 REQ-21
export async function translateArray(
  call: TranslateCall,
  texts: string[],
  onKept: () => void = () => {},
): Promise<string[]> {
  const { answer, cut } = await call(texts);
  const checked = cut ? null : checkAnswer(answer, texts.length);
  if (checked && !checked.some((text, i) => isSuspicious(texts[i], text))) {
    return checked;
  }

  if (texts.length === 1 && checked) {
    onKept();
    return texts;
  }
  if (texts.length === 1) {
    throw new LlmError(ERROR_KEYS.SUBTITLE_TRANSLATION_INVALID_RESPONSE);
  }
  const half = Math.ceil(texts.length / 2);
  const first = await translateArray(call, texts.slice(0, half), onKept);
  const second = await translateArray(call, texts.slice(half), onKept);
  return [...first, ...second];
}
