import {
  parseEditionSwitchTarget,
  serializeEditionSwitchTarget,
} from './edition-switch-target';

// This suite exists because a pending edition switch is persisted JSON: if the validator
// rejected a snapshot written before ISRCs were dropped, the switch would be silently
// forgotten with no error anywhere, and the album would keep its old tracklist.

// Spec 164, REQ-3
const track = {
  recordingMbid: 'rec-1',
  discNumber: 1,
  position: 1,
  title: 'One',
  durationMs: 1000,
  artistCredit: null,
  artistMbids: [],
  recordingDisambiguation: null,
};

const target = (tracks: unknown[]) => ({
  tracks,
  album: { editionMbid: 'ed-1' },
  enrichAfter: false,
});

describe('edition switch target snapshot', () => {
  it('still parses a snapshot written with isrcs on its tracks', () => {
    const parsed = parseEditionSwitchTarget(
      target([{ ...track, isrcs: ['USRC11001234'] }]),
    );

    expect(parsed).not.toBeNull();
  });

  it('parses a snapshot without isrcs', () => {
    expect(parseEditionSwitchTarget(target([track]))).not.toBeNull();
  });

  it('serializes a target with no isrcs on any track', () => {
    const parsed = parseEditionSwitchTarget(target([track]));

    const json = JSON.stringify(serializeEditionSwitchTarget(parsed!));

    expect(json).not.toContain('isrc');
  });
});

// Spec 180, NFR-2: a dropped main name is silent, and a target stored before it existed must still
// apply or the pending switch is forgotten.
describe('edition switch target credited artists', () => {
  const artist = {
    name: 'BLiSS',
    mbid: 'mb-bliss',
    source: 'MUSICBRAINZ',
    sourceId: 'mb-bliss',
  };

  it('keeps the main name through serialize and parse', () => {
    const parsed = parseEditionSwitchTarget(
      serializeEditionSwitchTarget(
        parseEditionSwitchTarget(
          target([{ ...track, artists: [{ ...artist, mainName: 'Bliss' }] }]),
        )!,
      ),
    );

    expect(parsed!.tracks[0].artists[0].mainName).toBe('Bliss');
  });

  it('accepts a target stored without a main name', () => {
    expect(
      parseEditionSwitchTarget(target([{ ...track, artists: [artist] }])),
    ).not.toBeNull();
  });
});
