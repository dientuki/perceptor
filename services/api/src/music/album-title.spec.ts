import { effectiveAlbumTitle, validHandTitle } from './album-title';

// This suite exists because the hand title is read through one helper by every display reader and
// by the library writer: if the helper picked the catalog title, or let a blank or oversized title
// through, the album page, the folder name and the ALBUM tag would silently disagree with what the
// owner typed (Spec 144, REQ-16 REQ-17).
describe('effectiveAlbumTitle', () => {
  it('prefers the hand title over the catalog one', () => {
    expect(
      effectiveAlbumTitle({ title: 'Catalog', titleOverride: 'Mine' }),
    ).toBe('Mine');
  });

  it('falls back to the catalog title when there is no hand title', () => {
    expect(effectiveAlbumTitle({ title: 'Catalog', titleOverride: null })).toBe(
      'Catalog',
    );
    expect(effectiveAlbumTitle({ title: 'Catalog' })).toBe('Catalog');
  });
});

describe('validHandTitle', () => {
  it('trims the title', () => {
    expect(validHandTitle('  Mine  ')).toBe('Mine');
  });

  it('refuses a title that is blank after trimming', () => {
    expect(() => validHandTitle('   ')).toThrow();
    expect(() => validHandTitle('')).toThrow();
  });

  it('counts code points, not UTF-16 units', () => {
    expect(validHandTitle('😀'.repeat(512))).toHaveLength(1024);
    expect(() => validHandTitle('😀'.repeat(513))).toThrow();
  });

  it('refuses 513 characters and accepts 512', () => {
    expect(() => validHandTitle('x'.repeat(513))).toThrow();
    expect(validHandTitle('x'.repeat(512))).toHaveLength(512);
  });
});
