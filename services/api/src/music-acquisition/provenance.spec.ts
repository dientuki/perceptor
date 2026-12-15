import { musicProvenance, ProvenanceRow } from './provenance';

const converted = new Date('2026-12-04T18:04:11.000Z');
const downloaded = new Date('2026-12-04T17:00:00.000Z');

const row = (over: Partial<ProvenanceRow>): ProvenanceRow => ({
  kind: 'YOUTUBE_MUSIC',
  videoId: 'dQw4w9WgXcQ',
  sourcePath: null,
  conversion: 'CONVERTED',
  convertedAt: converted,
  downloadedAt: downloaded,
  sourceCodec: 'opus',
  sourceBitrateKbps: 160,
  sourceBitrateMode: null,
  sourceBitDepth: null,
  sourceSampleRateHz: null,
  ...over,
});

// This suite exists because these values are copied into every filed track: a magnet, an
// absolute path (Spec 136, NFR-4 NFR-5) or the wrong timestamp would leak or mislead from every
// library file with no error anywhere.
describe('musicProvenance', () => {
  it('builds the YouTube watch URL', () => {
    const p = musicProvenance(row({}));
    expect(p.provenanceProvider).toBe('youtube');
    expect(p.provenanceSource).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    expect(p.provenanceSourceQuality).toBe('Opus VBR 160 kbps');
  });

  it('omits the source for an invalid video id', () => {
    expect(
      musicProvenance(row({ videoId: 'not a valid id!' })).provenanceSource,
    ).toBeNull();
    expect(musicProvenance(row({ videoId: null })).provenanceSource).toBeNull();
  });

  it('uses the relative torrent path and never a magnet, tracker or absolute path', () => {
    const p = musicProvenance(
      row({
        kind: 'TORRENT_SEARCH',
        videoId: null,
        sourcePath: 'Album [FLAC]/03 - Track.flac',
      }),
    );
    expect(p.provenanceProvider).toBe('torrent');
    expect(p.provenanceSource).toBe('Album [FLAC]/03 - Track.flac');
    expect(p.provenanceSource).not.toMatch(/magnet:|tr=|^\//);
    expect(
      musicProvenance(
        row({ kind: 'TORRENT_FILE', sourcePath: '/downloads/x.flac' }),
      ).provenanceSource,
    ).toBeNull();
    expect(
      musicProvenance(row({ kind: 'TORRENT_FILE', sourcePath: null }))
        .provenanceSource,
    ).toBeNull();
  });

  // Spec 141, REQ-7 AC-5
  it('appends the cue track number to the image path, and only when there is one', () => {
    const image = { kind: 'TORRENT_SEARCH', sourcePath: 'Album/album.flac' };
    expect(
      musicProvenance(row({ ...image, cueTrackNumber: 3 })).provenanceSource,
    ).toBe('Album/album.flac [track 03]');
    expect(
      musicProvenance(row({ ...image, cueTrackNumber: null })).provenanceSource,
    ).toBe('Album/album.flac');
  });

  it('prefixes the listing title to the torrent path, and never to a rejected path', () => {
    const title =
      '(Rock) [CD] Band - Discography (3 releases) - 2003-2008, FLAC';
    expect(
      musicProvenance(
        row({
          kind: 'TORRENT_SEARCH',
          sourcePath: 'Band/2008 - Album/01 - Track.flac',
          releaseTitle: title,
        }),
      ).provenanceSource,
    ).toBe(`${title}/Band/2008 - Album/01 - Track.flac`);
    expect(
      musicProvenance(
        row({
          kind: 'TORRENT_FILE',
          sourcePath: 'Band/01.flac',
          releaseTitle: '  ',
        }),
      ).provenanceSource,
    ).toBe('Band/01.flac');
    expect(
      musicProvenance(
        row({ kind: 'TORRENT_FILE', sourcePath: null, releaseTitle: title }),
      ).provenanceSource,
    ).toBeNull();
    expect(
      musicProvenance(row({ kind: 'YOUTUBE_MUSIC', releaseTitle: title }))
        .provenanceSource,
    ).not.toContain(title);
  });

  it('takes ENCODED_AT from convertedAt only when converted', () => {
    expect(
      musicProvenance(row({ conversion: 'CONVERTED' })).provenanceEncodedAt,
    ).toBe(converted);
    expect(
      musicProvenance(row({ conversion: 'REMUXED' })).provenanceEncodedAt,
    ).toBe(downloaded);
    expect(
      musicProvenance(row({ conversion: 'KEPT' })).provenanceEncodedAt,
    ).toBe(downloaded);
  });

  it('keeps what is known for a row from before the feature (AC-8)', () => {
    const p = musicProvenance(
      row({
        conversion: 'REMUXED',
        downloadedAt: null,
        sourceCodec: null,
        sourceBitrateKbps: null,
      }),
    );
    expect(p).toEqual({
      provenanceProvider: 'youtube',
      provenanceSource: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      provenanceEncodedAt: null,
      provenanceSourceQuality: null,
    });
  });

  // Spec 147, REQ-5
  it('names an upload by its relative path, with the cue suffix and no release title', () => {
    const upload = {
      kind: 'LOCAL_FOLDER',
      videoId: null,
      releaseTitle: 'ignored',
    };

    const p = musicProvenance(
      row({ ...upload, sourcePath: 'Album/01 - Track.flac' }),
    );
    expect(p.provenanceProvider).toBe('upload');
    expect(p.provenanceSource).toBe('Album/01 - Track.flac');
    expect(
      musicProvenance(
        row({ ...upload, sourcePath: 'Album/album.flac', cueTrackNumber: 2 }),
      ).provenanceSource,
    ).toBe('Album/album.flac [track 02]');
    expect(
      musicProvenance(row({ ...upload, sourcePath: '/downloads/x.flac' }))
        .provenanceSource,
    ).toBeNull();
  });

  // Spec 170, REQ-7
  it('names a one-track upload by the bare file name, with the upload provider', () => {
    const p = musicProvenance(
      row({
        kind: 'LOCAL_FOLDER',
        videoId: null,
        sourcePath: '01 My Track.mp3',
        sourceCodec: 'mp3',
        sourceBitrateKbps: 320,
        sourceBitrateMode: 'CBR',
      }),
    );

    expect(p.provenanceProvider).toBe('upload');
    expect(p.provenanceSource).toBe('01 My Track.mp3');
  });
});

// Spec 162, REQ-12: a cut from a full-album video shares its watch URL with every other track of the
// disc, so only the range tells them apart; without it every file claims the whole video.
describe('musicProvenance of a video segment', () => {
  it('appends the range after the watch URL', () => {
    expect(
      musicProvenance(row({ segmentStartMs: 252_000, segmentEndMs: 520_000 }))
        .provenanceSource,
    ).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ [0:04:12-0:08:40]');
  });

  it('counts hours without padding them', () => {
    expect(
      musicProvenance(
        row({ segmentStartMs: 3_725_000, segmentEndMs: 7_199_999 }),
      ).provenanceSource,
    ).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ [1:02:05-1:59:59]');
  });
});
