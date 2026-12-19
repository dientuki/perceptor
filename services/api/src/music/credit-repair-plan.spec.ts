import { MusicCatalogSource } from '@prisma/client';
import { CatalogTrackArtist } from './catalog/types';
import { planCreditRepair, RepairableTrack } from './credit-repair-plan';

// The repair rewrites the artists filed into every tag of a track, so a wrong pairing tags a
// song with another song's guest, and a lax rule drops or invents one. Nothing raises: the file
// just reads the wrong artist. Each case pins one rule of the pairing.

// Spec 154, REQ-17
const mb = (name: string, mbid: string): CatalogTrackArtist => ({
  name,
  mbid,
  source: MusicCatalogSource.MUSICBRAINZ,
  sourceId: mbid,
});
const AMARANTHE = mb('Amaranthe', 'mb-ama');
const GOSSOW = mb('Angela Gossow', 'mb-gossow');

const track = (over: Partial<RepairableTrack> = {}): RepairableTrack => ({
  id: 7663,
  discNumber: 1,
  position: 14,
  recordingMbid: 'rec-14',
  artistMbids: ['mb-ama', 'mb-gossow'],
  credited: [AMARANTHE],
  ...over,
});
const release = [
  {
    discNumber: 1,
    position: 12,
    recordingMbid: 'rec-12',
    artists: [AMARANTHE],
  },
  {
    discNumber: 1,
    position: 14,
    recordingMbid: 'rec-14',
    artists: [AMARANTHE, GOSSOW],
  },
];

describe('planCreditRepair', () => {
  it('restores the guest the backfill dropped from the release credit', () => {
    expect(planCreditRepair([track()], release)).toEqual([
      { trackId: 7663, artists: [AMARANTHE, GOSSOW] },
    ]);
  });

  it('leaves a track whose credit already holds every artist', () => {
    expect(
      planCreditRepair([track({ credited: [AMARANTHE, GOSSOW] })], release),
    ).toEqual([]);
  });

  it('refuses a release track that is another recording', () => {
    expect(
      planCreditRepair([track({ recordingMbid: 'rec-other' })], release),
    ).toEqual([]);
  });

  it('refuses a release credit that lacks one of the stored artist ids', () => {
    expect(
      planCreditRepair(
        [track({ artistMbids: ['mb-ama', 'mb-someone-else'] })],
        release,
      ),
    ).toEqual([]);
  });

  it('pairs by disc and position, never by title', () => {
    expect(
      planCreditRepair([track({ position: 12, recordingMbid: null })], release),
    ).toEqual([]);
  });
});
