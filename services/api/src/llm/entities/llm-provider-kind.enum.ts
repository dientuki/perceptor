import { registerEnumType } from '@nestjs/graphql';

// Spec 105, REQ-1
export enum LlmProviderKind {
  OLLAMA = 'OLLAMA',
}

registerEnumType(LlmProviderKind, { name: 'LlmProviderKind' });
