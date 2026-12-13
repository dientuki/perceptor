import { PROJECT_URL, perceptorVersion, userAgent } from './user-agent';

// This suite exists because MusicBrainz identifies, throttles and eventually
// blocks clients by their User-Agent, and the header is never shown anywhere:
// a blank contact rendering as `( )`, an untrimmed value, or an extra field
// leaking an installation detail all reach musicbrainz.org with no error on
// our side (Spec 125, REQ-3 AC-15). Exact string equality is the point: any
// extra byte in the header fails here.
describe('userAgent', () => {
  it.each([
    ['an empty contact', ''],
    ['a whitespace-only contact', '  \t '],
    ['an absent contact', undefined],
  ])('falls back to the project URL for %s', (_label, contact) => {
    expect(userAgent('v1.2.3', contact)).toBe(
      `Perceptor/v1.2.3 ( ${PROJECT_URL} )`,
    );
  });

  it('uses the configured contact, trimmed, and nothing else', () => {
    expect(userAgent('dev', '  admin@example.org ')).toBe(
      'Perceptor/dev ( admin@example.org )',
    );
  });

  it('points the fallback at the public project page', () => {
    expect(PROJECT_URL).toBe('https://github.com/dientuki/perceptor');
  });
});

describe('perceptorVersion', () => {
  const original = process.env.PERCEPTOR_VERSION;

  afterEach(() => {
    if (original === undefined) delete process.env.PERCEPTOR_VERSION;
    else process.env.PERCEPTOR_VERSION = original;
  });

  it('reads the release tag, trimmed', () => {
    process.env.PERCEPTOR_VERSION = ' v0.9.0 ';
    expect(perceptorVersion()).toBe('v0.9.0');
  });

  it.each([[''], ['   ']])('falls back to dev for %p', (value) => {
    process.env.PERCEPTOR_VERSION = value;
    expect(perceptorVersion()).toBe('dev');
  });

  it('falls back to dev when unset', () => {
    delete process.env.PERCEPTOR_VERSION;
    expect(perceptorVersion()).toBe('dev');
  });
});
