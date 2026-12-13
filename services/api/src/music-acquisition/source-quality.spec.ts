import { formatSourceQuality, normalizeBitrateMode } from './source-quality';

const facts = (over: Partial<Parameters<typeof formatSourceQuality>[0]>) => ({
  codec: null,
  bitrateKbps: null,
  bitrateMode: null,
  bitDepth: null,
  sampleRateHz: null,
  ...over,
});

// This suite exists because the quality string is written into every filed track: a wrong
// format or default mode (Spec 136, NFR-5) would sit in the whole library with no error anywhere,
// so each row of the format table is pinned here.
describe('formatSourceQuality', () => {
  it('writes a declared CBR mp3', () => {
    expect(
      formatSourceQuality(
        facts({ codec: 'mp3', bitrateKbps: 320, bitrateMode: 'CBR' }),
      ),
    ).toBe('MP3 320 kbps CBR');
  });

  it('writes a declared VBR mp3', () => {
    expect(
      formatSourceQuality(
        facts({ codec: 'mp3', bitrateKbps: 245, bitrateMode: 'VBR' }),
      ),
    ).toBe('MP3 VBR 245 kbps');
  });

  it('defaults an undeclared mp3 to CBR', () => {
    expect(formatSourceQuality(facts({ codec: 'mp3', bitrateKbps: 192 }))).toBe(
      'MP3 192 kbps CBR',
    );
  });

  it('defaults undeclared opus and vorbis to VBR', () => {
    expect(
      formatSourceQuality(facts({ codec: 'opus', bitrateKbps: 160 })),
    ).toBe('Opus VBR 160 kbps');
    expect(
      formatSourceQuality(facts({ codec: 'vorbis', bitrateKbps: 128 })),
    ).toBe('Vorbis VBR 128 kbps');
  });

  it('defaults undeclared aac to CBR', () => {
    expect(formatSourceQuality(facts({ codec: 'aac', bitrateKbps: 128 }))).toBe(
      'AAC 128 kbps CBR',
    );
  });

  it('writes no mode for an unknown lossy codec', () => {
    expect(
      formatSourceQuality(facts({ codec: 'wmav2', bitrateKbps: 128 })),
    ).toBe('WMAV2 128 kbps');
  });

  it('keeps the name and VBR when the bitrate is missing', () => {
    expect(formatSourceQuality(facts({ codec: 'opus' }))).toBe('Opus VBR');
    expect(formatSourceQuality(facts({ codec: 'mp3' }))).toBe('MP3');
  });

  it('writes lossless bit depth and sample rate without trailing zeros', () => {
    expect(
      formatSourceQuality(
        facts({ codec: 'flac', bitDepth: 16, sampleRateHz: 44100 }),
      ),
    ).toBe('FLAC 16-bit 44.1 kHz');
    expect(
      formatSourceQuality(
        facts({ codec: 'flac', bitDepth: 24, sampleRateHz: 96000 }),
      ),
    ).toBe('FLAC 24-bit 96 kHz');
    expect(
      formatSourceQuality(
        facts({ codec: 'alac', bitDepth: 24, sampleRateHz: 48000 }),
      ),
    ).toBe('ALAC 24-bit 48 kHz');
  });

  it('names any pcm codec WAV', () => {
    expect(
      formatSourceQuality(
        facts({ codec: 'pcm_s16le', bitDepth: 16, sampleRateHz: 44100 }),
      ),
    ).toBe('WAV 16-bit 44.1 kHz');
  });

  it('drops a lossless part that was not measured', () => {
    expect(
      formatSourceQuality(facts({ codec: 'flac', sampleRateHz: 44100 })),
    ).toBe('FLAC 44.1 kHz');
    expect(formatSourceQuality(facts({ codec: 'flac' }))).toBe('FLAC');
  });

  it('returns null with no codec', () => {
    expect(formatSourceQuality(facts({ bitrateKbps: 320 }))).toBeNull();
    expect(formatSourceQuality(facts({ codec: '  ' }))).toBeNull();
  });
});

describe('normalizeBitrateMode', () => {
  it('upper-cases CBR and VBR and nulls everything else', () => {
    expect(normalizeBitrateMode('cbr')).toBe('CBR');
    expect(normalizeBitrateMode('VBR')).toBe('VBR');
    expect(normalizeBitrateMode('ABR')).toBeNull();
    expect(normalizeBitrateMode('')).toBeNull();
    expect(normalizeBitrateMode(null)).toBeNull();
  });
});
