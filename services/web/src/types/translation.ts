// Spec 105, REQ-1
export type LlmProviderKind = "OLLAMA";

export interface LlmModel {
  id: number;
  providerId: number;
  model: string;
  label: string | null;
  inUse: boolean;
}

export interface LlmProvider {
  id: number;
  kind: LlmProviderKind;
  name: string;
  baseUrl: string;
  enabled: boolean;
  models: LlmModel[];
}

export interface LlmProviderInput {
  kind: LlmProviderKind;
  name: string;
  baseUrl: string;
  enabled: boolean;
}

export interface LlmModelInput {
  model: string;
  label: string | null;
}

export interface LlmModelTestResult {
  ok: boolean;
  elapsedMs: number;
  errorKey: string | null;
}

// Spec 105, REQ-20
export interface TranslationRulesInput {
  vocabulary: string;
  grammar: string;
}

export interface TranslationRules extends TranslationRulesInput {
  baseVocabulary: string;
  baseGrammar: string;
}

export type LlmActionResult =
  | { ok: true }
  | { error: string; errorKey?: string };

export type LlmModelTestOutcome =
  | { result: LlmModelTestResult }
  | { error: string; errorKey?: string };
