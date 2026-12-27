/**
 * A wrong judgement here is silent in both directions: a Japanese
 * title judged readable hides the "Convertir a legible" button for good, and a Hangul or Cyrillic
 * title judged Japanese offers a romaji conversion that mangles it. A credit rebuilt against the
 * wrong name would be written into every filed track's ARTIST tag with no error anywhere.
 */
import {
  effectiveArtistCredit,
  effectiveArtistName,
  effectiveTrackTitle,
  isJapanese,
} from './readable-names';

describe('isJapanese', () => {
  it.each([
    ['ソウゲンノカゼ'],
    ['そうげんのかぜ'],
    ['藤間仁'],
    ['敏感な風景 ~Short size~'],
    ['Theme of 草原'],
  ])('reads %s as Japanese', (text) => {
    expect(isJapanese(text)).toBe(true);
  });

  it.each([
    ['Sougen no Kaze'],
    [''],
    ['한국어 노래'],
    ['Привет, мир'],
    ['ー'],
    ['~ー~ 123'],
  ])('reads %p as readable', (text) => {
    expect(isJapanese(text)).toBe(false);
  });

  it('treats null and undefined as readable', () => {
    expect(isJapanese(null)).toBe(false);
    expect(isJapanese(undefined)).toBe(false);
  });
});

describe('effective values', () => {
  it('prefers the readable value and falls back to the catalog one', () => {
    expect(effectiveTrackTitle({ title: '草原', titleOverride: 'Sougen' })).toBe(
      'Sougen',
    );
    expect(effectiveTrackTitle({ title: '草原', titleOverride: null })).toBe(
      '草原',
    );
    expect(effectiveArtistName({ name: '藤間仁' })).toBe('藤間仁');
    expect(effectiveArtistName({ name: '藤間仁', nameOverride: 'Fujima Jin' })).toBe(
      'Fujima Jin',
    );
  });
});

describe('effectiveArtistCredit', () => {
  const named = (name: string, resolved: string = name) => ({ name, resolved });

  it('replaces a renamed artist inside the credit', () => {
    expect(
      effectiveArtistCredit('藤間仁', [named('藤間仁', 'Fujima Jin')]),
    ).toBe('Fujima Jin');
  });

  it('replaces two artists in order and keeps the joiners', () => {
    expect(
      effectiveArtistCredit('藤間仁 feat. 宇多田ヒカル', [
        named('藤間仁', 'Fujima Jin'),
        named('宇多田ヒカル', 'Utada Hikaru'),
      ]),
    ).toBe('Fujima Jin feat. Utada Hikaru');
  });

  it('keeps a credited artist whose name does not change', () => {
    expect(
      effectiveArtistCredit('Cher & Someone', [
        named('Cher'),
        named('Someone'),
      ]),
    ).toBe('Cher & Someone');
  });

  it('returns the credit unchanged when a name is not in the string', () => {
    expect(
      effectiveArtistCredit('Other Name', [named('藤間仁', 'Fujima Jin')]),
    ).toBe('Other Name');
  });

  it('returns null for a track with no credit', () => {
    expect(effectiveArtistCredit(null, [])).toBeNull();
  });
});
