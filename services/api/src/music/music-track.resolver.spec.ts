import { MusicTrackResolver } from './music-track.resolver';
import { MusicLibraryService } from './music-library.service';
import { MusicTrack } from './entities/music-track.entity';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicTrackFileRow, musicTrackFileFacts } from '@/music-acquisition/music-download.projection';

const ADMIN: AuthPrincipal = { type: 'user', id: 'admin', username: 'admin', jti: 'a' };
const MEMBER: AuthPrincipal = { type: 'user', id: 'member', username: 'member', jti: 'm' };

const fileRow = (overrides: Partial<MusicTrackFileRow>): MusicTrackFileRow => ({
  id: 1,
  status: 'READY',
  errorKey: null,
  discardedAt: null,
  relativePath: 'Artist/Album/01.opus',
  audioContainer: 'ogg',
  audioCodec: 'opus',
  audioBitrateKbps: 160,
  conversion: null,
  convertedAt: null,
  ...overrides,
});

const trackFrom = (rows: MusicTrackFileRow[]): MusicTrack =>
  ({ id: 9, ...musicTrackFileFacts(rows) }) as MusicTrack;

// This suite exists because `audioConversion` leaks or vanishes with no error anywhere (Spec 127,
// REQ-3 REQ-9): the outcome is admin-only, so a resolver that forgets the fresh `isAdmin` read
// hands it to every member; and the field is projected from the same row `musicTrackFileFacts`
// picks, so a select that drops `conversion` or a projection that ignores `convertedAt` makes an
// admin read null for a converted track, or an outcome for a file that is still being converted.
describe('MusicTrackResolver.audioConversion', () => {
  let resolver: MusicTrackResolver;
  let library: { isAdmin: jest.Mock; trackFileFacts: jest.Mock };

  beforeEach(() => {
    library = {
      isAdmin: jest.fn(async (userId: string) => userId === 'admin'),
      trackFileFacts: jest.fn(),
    };
    resolver = new MusicTrackResolver(library as unknown as MusicLibraryService);
  });

  it.each(['CONVERTED', 'REMUXED', 'KEPT'])('returns %s to an admin and null to a non-admin', async (outcome) => {
    const track = trackFrom([fileRow({ conversion: outcome, convertedAt: new Date() })]);

    await expect(resolver.audioConversion(track, ADMIN, {})).resolves.toBe(outcome);
    await expect(resolver.audioConversion(track, MEMBER, {})).resolves.toBeNull();
  });

  it('returns null to an admin while the downloaded file has not reached its final format', async () => {
    const track = trackFrom([fileRow({ conversion: 'CONVERTED', convertedAt: null })]);

    await expect(resolver.audioConversion(track, ADMIN, {})).resolves.toBeNull();
  });

  it('returns null to a service principal without reading any user', async () => {
    const track = trackFrom([fileRow({ conversion: 'KEPT', convertedAt: new Date() })]);

    await expect(resolver.audioConversion(track, { type: 'service', name: 'worker' }, {})).resolves.toBeNull();
    expect(library.isAdmin).not.toHaveBeenCalled();
  });

  it('falls back to the file facts when the parent was not projected with them', async () => {
    library.trackFileFacts.mockResolvedValue(
      musicTrackFileFacts([fileRow({ conversion: 'REMUXED', convertedAt: new Date() })]),
    );

    await expect(resolver.audioConversion({ id: 9 } as MusicTrack, ADMIN, {})).resolves.toBe('REMUXED');
  });
});
