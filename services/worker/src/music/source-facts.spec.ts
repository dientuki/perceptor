// Defends against a wrong or invented source quality reaching the filed track: a bitrate read from
// the wrong place, a 0 reported as a measurement, or a lossless depth guessed when ffprobe gave none.
// A misread here is written into the file's PERCEPTOR_SOURCE_QUALITY tag and nobody sees it fail.

// Spec 136, REQ-1

import { describe, expect, it } from 'vitest';
import { sourceFacts } from './source-facts';

describe('sourceFacts', () => {
  it('reads a 24-bit 96 kHz FLAC probe', () => {
    expect(
      sourceFacts({
        streams: [
          {
            codec_type: 'audio',
            codec_name: 'FLAC',
            sample_rate: '96000',
            bits_per_raw_sample: '24',
            bits_per_sample: 0,
            bit_rate: '2900000',
          },
        ],
        format: { format_name: 'flac' },
      }),
    ).toEqual({ sourceCodec: 'flac', sourceBitrateKbps: 2900, sourceBitDepth: 24, sourceSampleRateHz: 96000 });
  });

  it('falls back to the format bitrate when the Opus stream has none', () => {
    expect(
      sourceFacts({
        streams: [{ codec_type: 'audio', codec_name: 'opus', sample_rate: '48000' }],
        format: { format_name: 'ogg', bit_rate: '139000' },
      }),
    ).toEqual({ sourceCodec: 'opus', sourceBitrateKbps: 139, sourceBitDepth: null, sourceSampleRateHz: 48000 });
  });

  it('uses bits_per_sample when bits_per_raw_sample is absent', () => {
    const facts = sourceFacts({ streams: [{ codec_type: 'audio', codec_name: 'flac', bits_per_sample: 16 }] });
    expect(facts.sourceBitDepth).toBe(16);
  });

  it('reports null, never 0 or NaN, for missing or zero fields', () => {
    expect(
      sourceFacts({
        streams: [
          { codec_type: 'audio', codec_name: 'mp3', bit_rate: '0', bits_per_sample: 0, bits_per_raw_sample: 'N/A' },
        ],
        format: { format_name: 'mp3', bit_rate: 'N/A' },
      }),
    ).toEqual({ sourceCodec: 'mp3', sourceBitrateKbps: null, sourceBitDepth: null, sourceSampleRateHz: null });
  });

  it('reports all nulls when there is no audio stream', () => {
    expect(sourceFacts({ streams: [{ codec_type: 'video', codec_name: 'mjpeg' }] })).toEqual({
      sourceCodec: null,
      sourceBitrateKbps: null,
      sourceBitDepth: null,
      sourceSampleRateHz: null,
    });
    expect(sourceFacts({})).toEqual({
      sourceCodec: null,
      sourceBitrateKbps: null,
      sourceBitDepth: null,
      sourceSampleRateHz: null,
    });
  });

  it('measures the first audio stream, skipping a cover-art video stream', () => {
    const facts = sourceFacts({
      streams: [
        { codec_type: 'video', codec_name: 'mjpeg', bit_rate: '999999' },
        { codec_type: 'audio', codec_name: 'mp3', bit_rate: '245000', sample_rate: '44100' },
      ],
    });
    expect(facts.sourceCodec).toBe('mp3');
    expect(facts.sourceBitrateKbps).toBe(245);
  });
});
