// A wrong shift puts every translated line out of sync with the picture, and nothing errors:
// the file embeds, the track is listed and the job reads completed.
import { shiftCues } from './shift-cues';
import { parseSrt } from './srt-cues';

const cues = parseSrt(
  '1\n00:00:01,000 --> 00:00:02,000\na\n\n2\n00:59:59,800 --> 01:00:01,000 X1:10\nb\n',
);
const timings = (offsetMs: number) =>
  shiftCues(cues, offsetMs).map((cue) => cue.timing);

describe('shiftCues', () => {
  it('returns the timings verbatim at offset 0', () => {
    expect(shiftCues(cues, 0)).toEqual(cues);
  });

  it('adds a positive offset across the hour and keeps what follows the times', () => {
    expect(timings(1500)).toEqual([
      '00:00:02,500 --> 00:00:03,500',
      '01:00:01,300 --> 01:00:02,500 X1:10',
    ]);
  });

  it('subtracts a negative offset and clamps a negative start to zero', () => {
    expect(timings(-1500)).toEqual([
      '00:00:00,000 --> 00:00:00,500',
      '00:59:58,300 --> 00:59:59,500 X1:10',
    ]);
  });

  it('drops a cue that would end at or before zero and keeps the other numbers', () => {
    expect(shiftCues(cues, -2000).map((cue) => cue.number)).toEqual(['2']);
  });
});
