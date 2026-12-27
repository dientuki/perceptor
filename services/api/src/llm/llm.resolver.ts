import { UseGuards } from '@nestjs/common';
import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AdminGuard } from '@/auth/guards/admin.guard';
import { LlmProvider } from './entities/llm-provider.entity';
import { LlmModel } from './entities/llm-model.entity';
import { LlmModelTestResult } from './entities/llm-model-test-result.entity';
import { LlmProviderInput } from './dto/llm-provider.input';
import { LlmModelInput } from './dto/llm-model.input';
import { TranslationRulesInput } from './dto/translation-rules.input';
import { TranslationRules } from './entities/translation-rules.entity';
import { LlmService } from './llm.service';
import { TranslationRulesService } from './translation-rules.service';

// Spec 105, REQ-3
@Resolver()
export class LlmResolver {
  constructor(
    private readonly llm: LlmService,
    private readonly rules: TranslationRulesService,
  ) {}

  @UseGuards(AdminGuard)
  @Query(() => [LlmProvider], {
    name: 'llmProviders',
    description: 'Admin-only.',
  })
  llmProviders(): Promise<LlmProvider[]> {
    return this.llm.providers();
  }

  @UseGuards(AdminGuard)
  @Mutation(() => LlmProvider, {
    name: 'createLlmProvider',
    description: 'Admin-only.',
  })
  createLlmProvider(
    @Args('input') input: LlmProviderInput,
  ): Promise<LlmProvider> {
    return this.llm.createProvider(input);
  }

  @UseGuards(AdminGuard)
  @Mutation(() => LlmProvider, {
    name: 'updateLlmProvider',
    description: 'Admin-only.',
  })
  updateLlmProvider(
    @Args('id', { type: () => Int }) id: number,
    @Args('input') input: LlmProviderInput,
  ): Promise<LlmProvider> {
    return this.llm.updateProvider(id, input);
  }

  @UseGuards(AdminGuard)
  @Mutation(() => Boolean, {
    name: 'deleteLlmProvider',
    description: 'Admin-only.',
  })
  deleteLlmProvider(
    @Args('id', { type: () => Int }) id: number,
  ): Promise<boolean> {
    return this.llm.deleteProvider(id);
  }

  @UseGuards(AdminGuard)
  @Mutation(() => LlmModel, {
    name: 'createLlmModel',
    description: 'Admin-only.',
  })
  createLlmModel(
    @Args('providerId', { type: () => Int }) providerId: number,
    @Args('input') input: LlmModelInput,
  ): Promise<LlmModel> {
    return this.llm.createModel(providerId, input);
  }

  @UseGuards(AdminGuard)
  @Mutation(() => LlmModel, {
    name: 'updateLlmModel',
    description: 'Admin-only.',
  })
  updateLlmModel(
    @Args('id', { type: () => Int }) id: number,
    @Args('input') input: LlmModelInput,
  ): Promise<LlmModel> {
    return this.llm.updateModel(id, input);
  }

  @UseGuards(AdminGuard)
  @Mutation(() => Boolean, {
    name: 'deleteLlmModel',
    description: 'Admin-only.',
  })
  deleteLlmModel(
    @Args('id', { type: () => Int }) id: number,
  ): Promise<boolean> {
    return this.llm.deleteModel(id);
  }

  @UseGuards(AdminGuard)
  @Mutation(() => LlmModel, {
    name: 'useLlmModel',
    description:
      'Admin-only. Puts this model in use and takes the mark from any other (REQ-2).',
  })
  useLlmModel(@Args('id', { type: () => Int }) id: number): Promise<LlmModel> {
    return this.llm.useModel(id);
  }

  @UseGuards(AdminGuard)
  @Mutation(() => LlmModelTestResult, {
    name: 'testLlmModel',
    description: 'Admin-only, synchronous (REQ-4). Stores nothing.',
  })
  testLlmModel(
    @Args('id', { type: () => Int }) id: number,
  ): Promise<LlmModelTestResult> {
    return this.llm.testModel(id);
  }

  // Spec 105, REQ-20
  @UseGuards(AdminGuard)
  @Query(() => TranslationRules, {
    name: 'translationRules',
    description: 'Admin-only (REQ-20).',
  })
  translationRules(): Promise<TranslationRules> {
    return this.rules.read();
  }

  @UseGuards(AdminGuard)
  @Mutation(() => TranslationRules, {
    name: 'saveTranslationRules',
    description:
      'Admin-only (REQ-20). Replaces both lists, or refuses and stores nothing.',
  })
  saveTranslationRules(
    @Args('input') input: TranslationRulesInput,
  ): Promise<TranslationRules> {
    return this.rules.save(input);
  }
}
