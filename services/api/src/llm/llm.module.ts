import { Module } from '@nestjs/common';
import { OllamaClient } from '@/clients/llm/ollama.client';
import { LlmResolver } from './llm.resolver';
import { LlmService } from './llm.service';
import { TranslationRulesService } from './translation-rules.service';

// Spec 105, REQ-3
@Module({
  providers: [OllamaClient, LlmService, TranslationRulesService, LlmResolver],
  exports: [OllamaClient, TranslationRulesService],
})
export class LlmModule {}
