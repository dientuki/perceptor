import { editionLabel } from './edition-label';

// The label replaces an opaque MBID on the album page, so the bug this suite
// defends against is a label that is wrong without any error: a country code
// shown raw, a title repeated on every edition, or a part that is empty but
// still leaves a dangling separator (Spec 148, REQ-11 AC-12).
describe('editionLabel (Spec 148, REQ-11)', () => {
  const base = {
    title: 'The Nexus',
    disambiguation: null,
    format: null,
    country: null,
  };

  it('joins description, format and country with dashes', () => {
    expect(
      editionLabel(
        {
          ...base,
          disambiguation: 'limited edition',
          format: 'CD',
          country: 'XE',
        },
        'The Nexus',
      ),
    ).toBe('Limited Edition - CD - Europe');
  });

  it('reads Digital Media as Digital and capitalizes the description', () => {
    expect(
      editionLabel(
        { ...base, disambiguation: 'Spotify version', format: 'Digital Media' },
        'The Nexus',
      ),
    ).toBe('Spotify Version - Digital');
  });

  it('gives only the format when nothing else is known', () => {
    expect(
      editionLabel({ ...base, format: 'Digital Media' }, 'The Nexus'),
    ).toBe('Digital');
  });

  it('names a real country and the two MusicBrainz areas', () => {
    expect(
      editionLabel(
        { ...base, disambiguation: 'deluxe', format: 'CD', country: 'JP' },
        'The Nexus',
      ),
    ).toBe('Deluxe - CD - Japan');
    expect(editionLabel({ ...base, country: 'XW' }, 'The Nexus')).toBe(
      'Worldwide',
    );
  });

  it('keeps an unknown country code as written', () => {
    expect(editionLabel({ ...base, country: 'ZZ' }, 'The Nexus')).toBe('ZZ');
  });

  it('uses the edition title only when it differs from the album title', () => {
    expect(
      editionLabel({ ...base, title: 'the nexus ', format: 'CD' }, 'The Nexus'),
    ).toBe('CD');
    expect(
      editionLabel(
        { ...base, title: 'The Nexus (Deluxe)', format: 'CD' },
        'The Nexus',
      ),
    ).toBe('The Nexus (Deluxe) - CD');
  });

  it('prefers the description over the title', () => {
    expect(
      editionLabel(
        { ...base, title: 'The Nexus (Deluxe)', disambiguation: 'japan' },
        'The Nexus',
      ),
    ).toBe('Japan');
  });

  it('answers null with nothing to say and never leaves a separator', () => {
    expect(editionLabel(base, 'The Nexus')).toBeNull();
    expect(
      editionLabel(
        { ...base, disambiguation: '  ', format: '', country: ' ' },
        'The Nexus',
      ),
    ).toBeNull();
    expect(editionLabel({ ...base, country: 'JP' }, 'The Nexus')).toBe('Japan');
  });
});
