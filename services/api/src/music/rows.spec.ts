import { MbTrack } from '@/clients/musicbrainz/types';
import { trackData } from './rows';

function track(recordingDisambiguation: string | null): MbTrack {
  return {
    recordingMbid: 'rec-1',
    discNumber: 1,
    position: 1,
    title: 'Perfect Strangers',
    durationMs: 300000,
    isrcs: [],
    artistCredit: 'Dream Theater',
    artistMbids: [],
    recordingDisambiguation,
  };
}

// This suite exists because every track row is written through trackData: if
// it stops carrying the recording disambiguation, a live recording's correct
// live candidates are rejected and the track reads no_match with no error
// anywhere; and a disambiguation longer than the column would make the whole
// album's createMany fail (Spec 139, REQ-5).
describe('trackData', () => {
  it('writes the recording disambiguation', () => {
    const live = 'live, 1995-01-31: Ronnie Scott’s Jazz Club, London, England, UK';
    expect(trackData([track(live)])[0].recordingDisambiguation).toBe(live);
  });

  it('writes null when the recording has none', () => {
    expect(trackData([track(null)])[0].recordingDisambiguation).toBeNull();
  });

  it('cuts a disambiguation to the column width', () => {
    const written = trackData([track('x'.repeat(600))])[0].recordingDisambiguation;
    expect(written).toHaveLength(512);
  });
});
