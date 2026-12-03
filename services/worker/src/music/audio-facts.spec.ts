// Defends against a track number read wrong from a torrent's files: `api` matches files to
// tracks by these numbers, so a misread `3/12`, an MP4 atom that is never found or a garbage
// value reported as `0` silently matches the wrong file or none. Inputs are ffprobe's own JSON
// shapes for FLAC, MP3 (ID3), M4A (MP4 atoms) and Ogg (stream-level Vorbis comments).

import { describe, expect, it } from 'vitest';
import { audioFacts, parseTagNumber } from './audio-facts';

const flacAudio = { codec_type: 'audio', codec_name: 'flac', duration: '245.000000' };

describe('audioFacts', () => {
  it('reads Vorbis TRACKNUMBER=03 and DISCNUMBER from a FLAC format', () => {
    const facts = audioFacts({
      streams: [flacAudio],
      format: {
        format_name: 'flac',
        duration: '245.333000',
        tags: { TITLE: 'Enter Sandman', TRACKNUMBER: '03', DISCNUMBER: '1', TRACKTOTAL: '12' },
      },
    });
    expect(facts).toEqual({
      readable: true,
      durationMs: 245333,
      codec: 'flac',
      discTag: 1,
      trackTag: 3,
      titleTag: 'Enter Sandman',
    });
  });

  it('reads ID3 track=3/12 and disc=2/2 as only the part before the slash', () => {
    const facts = audioFacts({
      streams: [{ codec_type: 'audio', codec_name: 'mp3' }],
      format: { format_name: 'mp3', duration: '180.5', tags: { track: '3/12', disc: '2/2', title: 'One' } },
    });
    expect(facts.trackTag).toBe(3);
    expect(facts.discTag).toBe(2);
    expect(facts.titleTag).toBe('One');
    expect(facts.codec).toBe('mp3');
  });

  it('reads an MP4 track atom from an m4a', () => {
    const facts = audioFacts({
      streams: [
        { codec_type: 'audio', codec_name: 'alac', duration: '201.0' },
        { codec_type: 'video', codec_name: 'mjpeg' },
      ],
      format: {
        format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
        duration: '201.012',
        tags: { major_brand: 'M4A ', track: '7/10', disc: '1/1', title: 'Fade to Black' },
      },
    });
    expect(facts.trackTag).toBe(7);
    expect(facts.discTag).toBe(1);
    expect(facts.codec).toBe('alac');
    expect(facts.durationMs).toBe(201012);
  });

  it('reads an APE Track tag and Ogg stream-level comments case-insensitively', () => {
    const ape = audioFacts({
      streams: [{ codec_type: 'audio', codec_name: 'ape' }],
      format: { format_name: 'ape', duration: '300', tags: { Track: '11', Title: 'Orion' } },
    });
    expect(ape.trackTag).toBe(11);
    expect(ape.titleTag).toBe('Orion');

    const ogg = audioFacts({
      streams: [{ codec_type: 'audio', codec_name: 'vorbis', tags: { TRACKNUMBER: '5', TITLE: 'Battery' } }],
      format: { format_name: 'ogg', duration: '312.2' },
    });
    expect(ogg.trackTag).toBe(5);
    expect(ogg.titleTag).toBe('Battery');
  });

  it('turns a garbage track or disc value into null, never 0', () => {
    for (const value of ['A1', 'x/12', '', '0', '00', '-3', '3.5', ' ']) {
      const facts = audioFacts({
        streams: [flacAudio],
        format: { format_name: 'flac', duration: '10', tags: { TRACKNUMBER: value, DISCNUMBER: value } },
      });
      expect(facts.trackTag, `track "${value}"`).toBeNull();
      expect(facts.discTag, `disc "${value}"`).toBeNull();
    }
  });

  it('falls back to the stream duration, then null, when the format has none', () => {
    const fromStream = audioFacts({
      streams: [{ codec_type: 'audio', codec_name: 'flac', duration: '12.5' }],
      format: { format_name: 'flac' },
    });
    expect(fromStream.durationMs).toBe(12500);

    const none = audioFacts({
      streams: [{ codec_type: 'audio', codec_name: 'flac' }],
      format: { format_name: 'flac', duration: 'N/A' },
    });
    expect(none.durationMs).toBeNull();
    expect(none.readable).toBe(true);
  });

  it('reports a file with no audio stream as unreadable with every fact null', () => {
    expect(
      audioFacts({
        streams: [{ codec_type: 'video', codec_name: 'mjpeg' }],
        format: { format_name: 'image2', duration: '0.04', tags: { track: '1' } },
      }),
    ).toEqual({
      readable: false,
      durationMs: null,
      codec: null,
      discTag: null,
      trackTag: null,
      titleTag: null,
    });
    expect(audioFacts({}).readable).toBe(false);
  });

  it('leaves missing tags null rather than empty or zero', () => {
    const facts = audioFacts({ streams: [flacAudio], format: { format_name: 'flac', tags: { TITLE: '  ' } } });
    expect(facts.trackTag).toBeNull();
    expect(facts.discTag).toBeNull();
    expect(facts.titleTag).toBeNull();
    expect(facts.durationMs).toBe(245000);
  });
});

describe('parseTagNumber', () => {
  it.each([
    ['03', 3],
    ['3/12', 3],
    [' 2 / 2 ', 2],
    ['12', 12],
    [null, null],
    ['1-03', null],
  ])('%s -> %s', (input, expected) => {
    expect(parseTagNumber(input)).toBe(expected);
  });
});
