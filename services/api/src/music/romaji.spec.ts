import type { Tokenizer } from 'kuromoji';
import { buildTokenizer } from './japanese-tokenizer';
import { toRomaji } from './romaji';

// This suite exists because the conversion is heuristic (kuromoji's word breaks and readings) and
// nothing else would tell us a dictionary or rule change silently re-spelled a title the owner is
// about to review: it runs the real dictionary over the 41 Japanese titles of album 4392 and pins
// each output beside the spelling the video's description uses, so every difference is visible here
// and none is hidden. Each row is the catalog title, the video's spelling, the converter's output.

// Spec 169, REQ-3
const ALBUM_4392: [string, string, string][] = [
  [
    '敏感な風景 ~Short size~',
    'Binkan na Fuukei ~Short size~',
    'Binkan na Fuukei ~Short size~',
  ],
  ['ソウゲンノカゼ', 'Sougen no Kaze', 'Sougen no Kaze'],
  ['ワラベウタ', 'Warabe Uta', 'Warabe Uta'],
  ['キボウノカゼ', 'Kibou no Kaze', 'Kibou no Kaze'],
  ['アタタカナオモイ', 'Atatakai Omoi', 'Atatakana Omoi'],
  ['ヨゾラミアゲテ', 'Yozora Miagete', 'Yozora Miagete'],
  ['エガオアフレテ', 'Egao Afurete', 'Egao Afurete'],
  ['ナギ', 'Nagi', 'Nagi'],
  ['スイテキ', 'Suiteki', 'Suiteki'],
  ['ハイヨルコントン', 'Haiyoru Konton', 'Haiyoru Konton'],
  ['ソクバク', 'Sokubaku', 'Sokubaku'],
  ['フレルユビサキ', 'Fureru Yubisaki', 'Fureru Yubisaki'],
  ['ハズムキモチ', 'Hazumu Kimochi', 'Hazumu Kimochi'],
  ['コドクノソコデ', 'Kodoku no Soko de', 'Kodoku no Soko de'],
  ['アザヤカナヒカリ', 'Asayaka na Hikari', 'Azayaka na Hikari'],
  ['ヨルトアメト', 'Yoru to Ame to', 'Yoru to Ame to'],
  ['コンメイノミチ', 'Konmei no Michi', 'Konmei no Michi'],
  ['フタリノヨルベ', 'Futari no Yorube', 'Futari no Yorube'],
  ['ミダレルココロ', 'Midareru Kokoro', 'Midareru Kokoro'],
  ['ツメタイヤミ', 'Tsumetai Yami', 'Tsumetai Yami'],
  ['ニビイロ', 'Nibi iro', 'Nibiiro'],
  ['ウズマクカゼ', 'Uzumaku Kaze', 'Uzumaku Kaze'],
  ['カコトミライト', 'Kako to Mirai to', 'Kako to Mirai to'],
  ['コクウノモン', 'Kokuu no Mon', 'Kokuu no Mon'],
  ['ナミダツウミ', 'Namida Tsuumi', 'Namidatsu Umi'],
  ['イツカミタアオゾラ', 'Itsuka Mita Aozora', 'Itsuka Mita Aozora'],
  ['ユウキュウヲオモウ', 'Yuukyuu wo Omou', 'Yuukyuu wo Omou'],
  ['カスカナヒカリ', 'Kasuka na Hikari', 'Kasuka na Hikari'],
  ['チカヅクキョリ', 'Chikaduku Kyori', 'Chikazuku Kyori'],
  ['キミノソバニ', 'Kimi no Sobani', 'Kimi no Soba ni'],
  ['カイランノヨル', 'Kairan no Yoru', 'Kairan no Yoru'],
  ['キシムクウキ', 'Kishimu Kuuki', 'Kishimu Kuuki'],
  ['トキノハザマニ', 'Toki no Hazama ni', 'Toki no Hazama ni'],
  ['ミエザルアシオト', 'Miezaru Ashioto', 'Miezaru Ashioto'],
  ['シチニノゾム', 'Shichini no Zomu', 'Shichi ni no Zomu'],
  ['クルウハグルマ', 'Kuruuhaguruma', 'Kuruu Haguruma'],
  ['カナシミノハテニ', 'Kanashimi no Hate ni', 'Kanashimi no Hate ni'],
  ['ミチルナゾ', 'Michiru Nazo', 'Michiru Nazo'],
  ['セマルゼツボウ', 'Semaru Zetsubou', 'Semaru Zetsubou'],
  ['ココロカサネテ', 'Kokoro Kasanete', 'Kokoro Kasanete'],
  ['テヲトリアッテ', 'Te wo Toriatte', 'Te wo Toriatte'],
];

describe('toRomaji over album 4392', () => {
  let tokenizer: Tokenizer;

  beforeAll(async () => {
    tokenizer = await buildTokenizer();
  });

  it.each(ALBUM_4392)('%s', (title, _video, expected) => {
    expect(toRomaji(title, 'title', tokenizer)).toBe(expected);
  });

  it('matches the video exactly on 33 of the 41 rows', () => {
    expect(ALBUM_4392).toHaveLength(41);
    expect(ALBUM_4392.filter(([, video, ours]) => video === ours)).toHaveLength(
      33,
    );
  });

  it.each([
    ['ソウゲンノカゼ', 'Sougen no Kaze'],
    ['敏感な風景 ~Short size~', 'Binkan na Fuukei ~Short size~'],
    ['テヲトリアッテ', 'Te wo Toriatte'],
  ])('writes %s as the spec requires', (title, expected) => {
    expect(toRomaji(title, 'title', tokenizer)).toBe(expected);
  });

  // Spec 169, REQ-3
  it.each([
    ['悲しみは誰の願いでもない', 'Kanashimi wa Dare no Negai demo Nai'],
    ['ペールムーンがゆれてる', 'Peerumuun ga Yureteru'],
    ['星が永遠を照らしてる', 'Hoshi ga Eien wo Terashiteru'],
    ['残酷よ希望となれ', 'Zankoku yo Kibou to Nare'],
    ['見上げるあの空で', 'Miageru Ano Sora de'],
    ['愛しき抗いよ、導け光へ', 'Itoshiki Aragai yo, Michibike Kou he'],
    ['星を求めて', 'Hoshi wo Motomete'],
    ['未来を開く鍵', 'Mirai wo Hiraku Kagi'],
    ['未来の模様', 'Mirai no Moyou'],
    ['LAMENT～やがて喜びを～', 'LAMENT～Yagate Yorokobi wo～'],
    ['そこにひとつだけ', 'Soko ni Hitotsu dake'],
    ['ふたりだけの夜', 'Futari dake no Yoru'],
    ['空にとけて', 'Sora ni Tokete'],
  ])(
    'writes the particles of %s as separate lower case words',
    (title, expected) => {
      expect(toRomaji(title, 'title', tokenizer)).toBe(expected);
    },
  );

  // Spec 169, REQ-3
  it.each([
    ['スローライフが始まる', 'Suroo Raifu ga Hajimaru'],
    ['のんびりとした時間', 'Nonbiri to Shita Jikan'],
    ['ドギマギする瞬間', 'Dogimagi Suru Shunkan'],
    ['魔物が住む森', 'Mamono ga Sumu Mori'],
    ['まだ知らない物語', 'Mada Shiranai Monogatari'],
    ['頁をめくろうどんな日も', 'Peeji wo Mekurou Donna Hi mo'],
    ['追い詰められた状況', 'Oitsumerareta Joukyou'],
    ['いざ!研究員への道!', 'Iza! Kenkyuuin he no Michi!'],
  ])('writes %s the way album 990092 needs it', (title, expected) => {
    expect(toRomaji(title, 'title', tokenizer)).toBe(expected);
  });

  // Spec 169, REQ-3
  it.each([
    ['妄想STAY', 'Mousou STAY'],
    ['心にあるキラキラを忘れないで', 'Kokoro ni Aru Kirakira wo Wasurenai de'],
    ['吐息 Scarlet', 'Toiki Scarlet'],
    ['うた 192k High Edition', 'Uta 192k High Edition'],
  ])('writes %s with the script boundaries kept apart', (title, expected) => {
    expect(toRomaji(title, 'title', tokenizer)).toBe(expected);
  });

  // Spec 169, REQ-3
  it.each([
    ['Paradeが生まれる', 'Parade ga Umareru'],
    [
      'どんな星空よりも、どんな思い出よりも',
      'Donna Hoshizora yori mo, Donna Omoide yori mo',
    ],
    ['空の色。', 'Sora no Iro.'],
    ['にんげんしっかく', 'Ningen Shikkaku'],
    ['もののけ', 'Mononoke'],
    ['ほかに', 'Hoka ni'],
  ])(
    'writes %s with the particle after Latin text and spaced punctuation',
    (title, expected) => {
      expect(toRomaji(title, 'title', tokenizer)).toBe(expected);
    },
  );

  it('leaves text with no Japanese in it untouched', () => {
    expect(toRomaji('colorless wind ~Short size~', 'title', tokenizer)).toBe(
      'colorless wind ~Short size~',
    );
  });

  it('writes an artist by its dictionary reading, every part capitalized', () => {
    // The spec's example reads Fujima Jin; the dictionary reads the name differently, which is why
    // the owner reviews every row.
    expect(toRomaji('藤間仁', 'artist', tokenizer)).toBe('Touma Hitoshi');
  });
});
