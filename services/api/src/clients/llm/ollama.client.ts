import { Injectable, Logger } from '@nestjs/common';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  CONTEXT_TOKENS,
  RETRY_BACKOFF_MS,
} from '@/subtitle-translation/constants';
import { LlmError } from './errors';
import { postJson } from './post-json';

export interface LlmChatRequest {
  baseUrl: string;
  model: string;
  system: string;
  texts: string[];
  timeoutMs: number;
  retries: number;
  backoffMs?: number;
}

export interface LlmChatAnswer {
  answer: string;
  cut: boolean;
}

const ANSWER_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: { n: { type: 'integer' }, t: { type: 'string' } },
    required: ['n', 't'],
  },
};

// Spec 105, REQ-8 REQ-9
@Injectable()
export class OllamaClient {
  private readonly logger = new Logger(OllamaClient.name);

  async chat(request: LlmChatRequest): Promise<LlmChatAnswer> {
    const backoffMs = request.backoffMs ?? RETRY_BACKOFF_MS;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.attempt(request);
      } catch (error) {
        const retry =
          error instanceof LlmError &&
          error.retryable &&
          attempt < request.retries;
        if (!retry) throw error;
        await new Promise((resolve) =>
          setTimeout(resolve, backoffMs * 2 ** attempt),
        );
      }
    }
  }

  private async attempt(request: LlmChatRequest): Promise<LlmChatAnswer> {
    let status: number;
    let body: string;
    try {
      ({ status, body } = await postJson(
        `${request.baseUrl.replace(/\/+$/, '')}/api/chat`,
        {
          model: request.model,
          stream: false,
          think: false,
          format: ANSWER_SCHEMA,
          options: { temperature: 0, num_ctx: CONTEXT_TOKENS },
          messages: [
            { role: 'system', content: request.system },
            {
              role: 'user',
              content: JSON.stringify(
                request.texts.map((t, index) => ({ n: index + 1, t })),
              ),
            },
          ],
        },
        request.timeoutMs,
      ));
    } catch {
      this.logger.warn('Ollama request failed without a response');
      throw unavailable();
    }

    if (status === 404) {
      throw new LlmError(ERROR_KEYS.SUBTITLE_TRANSLATION_MODEL_NOT_FOUND);
    }
    if (status < 200 || status >= 300) {
      this.logger.warn(`Ollama answered HTTP ${status}`);
      throw unavailable();
    }

    const parsed = parseBody(body);
    if (!parsed) {
      this.logger.warn(`Ollama answered HTTP ${status} with an unusable body`);
      throw unavailable();
    }
    return parsed;
  }
}

function unavailable(): LlmError {
  return new LlmError(ERROR_KEYS.SUBTITLE_TRANSLATION_PROVIDER_UNAVAILABLE);
}

function parseBody(body: string): LlmChatAnswer | null {
  try {
    const json = JSON.parse(body) as {
      message?: { content?: unknown };
      done_reason?: unknown;
    } | null;
    const content = json?.message?.content;
    return typeof content === 'string'
      ? { answer: content, cut: json?.done_reason === 'length' }
      : null;
  } catch {
    return null;
  }
}
