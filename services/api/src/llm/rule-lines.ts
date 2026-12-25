import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';

export type RuleField = 'vocabulary' | 'grammar';

// Spec 105, REQ-20
export const MAX_RULES = 40;
export const MAX_RULE_CHARS = 120;

const NOTE = /^(.*?)\s*\(([^()]*)\)$/;
const REFUSED = /[\p{C}\p{Zl}\p{Zp}{}[\]<>]/u;

function parseRule(line: string): string | null {
  const arrowed = line.replace(/→/g, '->');
  const [, body, note] = NOTE.exec(arrowed) ?? [null, arrowed, ''];
  const sides = body.split('->').map((side) => side.trim());
  if (sides.length !== 2 || sides.some((side) => !/[\p{L}\p{N}]/u.test(side))) {
    return null;
  }
  const text = `${sides[0]} -> ${sides[1]}${note.trim() ? ` (${note.trim()})` : ''}`;
  return REFUSED.test(text.replace(/->/g, '')) ? null : text;
}

// Spec 105, REQ-20 REQ-21
export function normalizeRules(field: RuleField, raw: string): string {
  const rules: string[] = [];
  raw.split(/\r\n|\r|\n/).forEach((source, index) => {
    const line = source.replace(/\t/g, ' ').trim();
    if (line === '') return;
    if (line.length > MAX_RULE_CHARS) {
      throw i18nError.badRequest(ERROR_KEYS.LLM_RULE_TOO_LONG, {
        field,
        line: index + 1,
        max: MAX_RULE_CHARS,
      });
    }
    const rule = parseRule(line);
    if (rule === null) {
      throw i18nError.badRequest(ERROR_KEYS.LLM_RULE_INVALID, {
        field,
        line: index + 1,
      });
    }
    rules.push(rule);
  });
  if (rules.length > MAX_RULES) {
    throw i18nError.badRequest(ERROR_KEYS.LLM_RULES_TOO_MANY, {
      field,
      max: MAX_RULES,
    });
  }
  return rules.join('\n');
}
