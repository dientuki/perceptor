import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import {
  BASE_GRAMMAR,
  BASE_VOCABULARY,
  OwnRules,
} from '@/subtitle-translation/prompts';
import { TranslationRulesInput } from './dto/translation-rules.input';
import { TranslationRules } from './entities/translation-rules.entity';
import { normalizeRules } from './rule-lines';

const KEYS = {
  vocabulary: 'translation_rules_vocabulary',
  grammar: 'translation_rules_grammar',
} as const;

// Spec 105, REQ-20
@Injectable()
export class TranslationRulesService {
  constructor(private readonly prisma: PrismaService) {}

  async own(): Promise<OwnRules> {
    const rows = await this.prisma.setting.findMany({
      where: { key: { in: Object.values(KEYS) } },
    });
    const value = (key: string) =>
      rows.find((row) => row.key === key)?.value ?? '';
    return { vocabulary: value(KEYS.vocabulary), grammar: value(KEYS.grammar) };
  }

  async read(): Promise<TranslationRules> {
    return this.withBase(await this.own());
  }

  async save(input: TranslationRulesInput): Promise<TranslationRules> {
    const own = {
      vocabulary: normalizeRules('vocabulary', input.vocabulary),
      grammar: normalizeRules('grammar', input.grammar),
    };
    await this.prisma.$transaction(
      (['vocabulary', 'grammar'] as const).map((field) =>
        this.prisma.setting.upsert({
          where: { key: KEYS[field] },
          update: { value: own[field] },
          create: { key: KEYS[field], value: own[field] },
        }),
      ),
    );
    return this.withBase(own);
  }

  private withBase(own: OwnRules): TranslationRules {
    return {
      ...own,
      baseVocabulary: BASE_VOCABULARY,
      baseGrammar: BASE_GRAMMAR,
    };
  }
}
