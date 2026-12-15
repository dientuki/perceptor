import { dirname, join } from 'node:path';
import kuromoji, { type Tokenizer } from 'kuromoji';

// Spec 169, REQ-3
export function buildTokenizer(): Promise<Tokenizer> {
  const dicPath = join(
    dirname(require.resolve('kuromoji/package.json')),
    'dict',
  );
  return new Promise((resolve, reject) => {
    kuromoji.builder({ dicPath }).build((err, tokenizer) => {
      if (err) reject(err);
      else resolve(tokenizer);
    });
  });
}
