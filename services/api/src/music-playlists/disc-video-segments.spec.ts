import { extractDiscVideoSegments } from './disc-video-segments';

const MIN = 60_000;
const base: Parameters<typeof extractDiscVideoSegments>[0] = {
  chapters: [],
  description: null,
  durationMs: 60 * MIN,
  channelName: null,
};

function fromDescription(
  description: string,
  extra: Partial<typeof base> = {},
) {
  return extractDiscVideoSegments({ ...base, description, ...extra });
}

// This suite exists because a cut point read wrong from a full-album video description (a stray
// timestamp taken as a track, a range read as two starts, a title's number kept as a time) shifts
// every later track's cut, and the files are then filed under the wrong names with no error
// anywhere (Spec 162, REQ-4). Chapters win, then the longest run of timestamp lines.
describe('extractDiscVideoSegments', () => {
  it('prefers chapters over the description', () => {
    const result = extractDiscVideoSegments({
      ...base,
      chapters: [
        { title: 'A', startMs: 0 },
        { title: 'B', startMs: 10 * MIN },
      ],
      description: '0:00 X\n5:00 Y\n9:00 Z',
    });
    expect(result?.source).toBe('CHAPTERS');
    expect(result?.segments).toEqual([
      { title: 'A', startMs: 0, endMs: 10 * MIN },
      { title: 'B', startMs: 10 * MIN, endMs: 60 * MIN },
    ]);
  });

  it('ends a start-only line where the next starts and the last at the video end', () => {
    const result = fromDescription('0:00 One\n4:30 Two\n9:00 Three');
    expect(result?.source).toBe('DESCRIPTION');
    expect(result?.segments).toEqual([
      { title: 'One', startMs: 0, endMs: 4.5 * MIN },
      { title: 'Two', startMs: 4.5 * MIN, endMs: 9 * MIN },
      { title: 'Three', startMs: 9 * MIN, endMs: 60 * MIN },
    ]);
  });

  it.each(['-', '–', '—', '~', 'to'])(
    'reads a range with the separator %s and keeps the gap',
    (sep) => {
      const result = fromDescription(
        `0:00 ${sep} 4:00 One\n5:00 ${sep} 9:00 Two`,
      );
      expect(result?.segments).toEqual([
        { title: 'One', startMs: 0, endMs: 4 * MIN },
        { title: 'Two', startMs: 5 * MIN, endMs: 9 * MIN },
      ]);
    },
  );

  it('reads H:MM:SS past one hour and bracketed stamps', () => {
    const result = fromDescription('[0:00] One\n(1:02:03) Two', {
      durationMs: 2 * 60 * MIN,
    });
    expect(result?.segments[1]).toEqual({
      title: 'Two',
      startMs: (62 * 60 + 3) * 1000,
      endMs: 120 * MIN,
    });
  });

  it('strips leading numbers, the separator and an artist prefix naming the channel', () => {
    const result = fromDescription(
      '01. 0:00 - Band - One\n2) 3:00 Band - Two\n#3 6:00 Other - Three',
      {
        channelName: 'Band',
      },
    );
    expect(result?.segments.map((s) => s.title)).toEqual([
      'One',
      'Two',
      'Other - Three',
    ]);
  });

  it('ignores a stray timestamp outside the longest run', () => {
    const result = fromDescription(
      '0:10 intro stamp\nnotes\n0:00 One\n3:00 Two\n6:00 Three',
    );
    expect(result?.segments.map((s) => s.title)).toEqual([
      'One',
      'Two',
      'Three',
    ]);
  });

  it('ignores a run whose starts do not increase or leave the video', () => {
    expect(fromDescription('0:00 One\n5:00 Two\n4:00 Three')).toBeNull();
    expect(fromDescription('0:00 One\n61:00 Two')).toBeNull();
  });

  it('gives none for fewer than two lines', () => {
    expect(fromDescription('0:00 One')).toBeNull();
    expect(fromDescription('no stamps here')).toBeNull();
    expect(
      extractDiscVideoSegments({
        ...base,
        chapters: [{ title: 'A', startMs: 0 }],
      }),
    ).toBeNull();
  });

  // Spec 162, REQ-4 rule 3: a start time at the end of a line (Wg9rIYnKGxA lists its tracks so).
  describe('start times at the end of a line', () => {
    const TRACKS: Array<[string, string]> = [
      ['Mystery Of A Blood Red Rose', '0:00'],
      ['Let The Storm Descend Upon You', '3:51'],
      ['The Haunting', '16:02'],
      ['Wolves Of Winter', '21:30'],
      ['Black Sun', '28:11'],
      ['Hollow Crown', '33:47'],
      ['Ash And Embers', '40:05'],
      ['Tide Of Sorrow', '46:20'],
      ['Moth To Flame', '51:58'],
      ['Lantern Road', '57:12'],
      ['Salt And Iron', '1:00:41'],
      ['A Restless Heart And Obsidian Skies', '1:04:35'],
    ];
    const description = [
      'Full album, remastered.',
      'Tracklist:',
      ...TRACKS.map(
        ([name, at], i) => `${String(i + 1).padStart(2, '0')}. ${name} ${at}`,
      ),
      '',
      'Line-up:',
      'Bass: John Smith 3:00 is not a track',
      'NOTE: recorded live',
    ].join('\n');
    const durationMs = 4234 * 1000;

    it('reads each trailing time as a start, ending at the next start and the last at the video end', () => {
      const result = fromDescription(description, { durationMs });
      expect(result?.source).toBe('DESCRIPTION');
      expect(result?.segments).toHaveLength(12);
      expect(result?.segments.slice(0, 3)).toEqual([
        { title: 'Mystery Of A Blood Red Rose', startMs: 0, endMs: 231_000 },
        {
          title: 'Let The Storm Descend Upon You',
          startMs: 231_000,
          endMs: 962_000,
        },
        { title: 'The Haunting', startMs: 962_000, endMs: 1_290_000 },
      ]);
      expect(result?.segments[11]).toEqual({
        title: 'A Restless Heart And Obsidian Skies',
        startMs: 3_875_000,
        endMs: durationMs,
      });
    });

    it('is ignored when the times do not increase or leave the video', () => {
      expect(fromDescription('One 0:00\nTwo 5:00\nThree 4:00')).toBeNull();
      expect(fromDescription('One 0:00\nTwo 61:00')).toBeNull();
    });

    it('needs at least two lines', () => {
      expect(fromDescription('One 3:00')).toBeNull();
    });

    it('lets a start-at-line-start description win and never reinterprets its lines', () => {
      const result = fromDescription('0:00 One 3:00\n3:00 Two 5:00', {
        durationMs: 360_000,
      });
      expect(result?.segments).toEqual([
        { title: 'One 3:00', startMs: 0, endMs: 180_000 },
        { title: 'Two 5:00', startMs: 180_000, endMs: 360_000 },
      ]);
    });

    it('reads H:MM:SS, brackets and the channel prefix', () => {
      const result = fromDescription('1. Band - One [0:00]\n2) Two (1:00:00)', {
        durationMs: 90 * 60 * 1000,
        channelName: 'Band',
      });
      expect(result?.segments).toEqual([
        { title: 'One', startMs: 0, endMs: 3_600_000 },
        { title: 'Two', startMs: 3_600_000, endMs: 5_400_000 },
      ]);
    });
  });
});
