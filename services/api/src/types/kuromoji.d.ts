declare module 'kuromoji' {
  export interface IpadicFeatures {
    surface_form: string;
    reading?: string;
    pos: string;
    pos_detail_1?: string;
    word_type: 'KNOWN' | 'UNKNOWN';
    word_position: number;
  }

  export interface Tokenizer {
    tokenize(text: string): IpadicFeatures[];
  }

  export interface TokenizerBuilder {
    build(callback: (err: Error | null, tokenizer: Tokenizer) => void): void;
  }

  export function builder(options: { dicPath: string }): TokenizerBuilder;

  const kuromoji: { builder: typeof builder };
  export default kuromoji;
}
