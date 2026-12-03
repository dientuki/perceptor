// Defends against downloading the wrong song, or none, with every status green. A cover, live take
// or karaoke version that outscores the official track is downloaded and reads DOWNLOADED; a track
// whose official upload only exists as a VIDEO result reads no_match although YouTube has it; a
// "(Remastered 2009)" suffix that sinks a correct match sends a whole remastered catalog to the
// correction dialog. The corpus under fixtures/matching/ is real YouTube Music search results,
// labelled by hand.

import { describe, expect, it } from 'vitest';
import { loadMatchingFixtures } from '../../scripts/matching-fixture';
import type { SearchCandidate, TrackQuery } from './candidate';
import { durationToleranceMs, MAX_KEPT_CANDIDATES, MATCH_THRESHOLD, scoreCandidate, scoreCandidates } from './score';

const corpus = loadMatchingFixtures().flatMap((fixture) => fixture.tracks);

function candidate(overrides: Partial<SearchCandidate> & Pick<SearchCandidate, 'videoId' | 'title'>): SearchCandidate {
  return { channel: null, durationMs: null, kind: 'SONG', thumbnailUrl: null, ...overrides };
}

const paranoid: TrackQuery = {
  artistName: 'Radiohead',
  trackTitle: 'Paranoid Android',
  albumTitle: 'OK Computer',
  durationMs: 383_000,
};

const official = candidate({
  videoId: 'official000',
  title: 'Paranoid Android',
  channel: 'Radiohead',
  durationMs: 384_000,
});

describe('scoreCandidates: a cover, live take or karaoke version never beats the official track', () => {
  it('picks the official track over versions with the same duration listed before it', () => {
    const versions = [
      candidate({ videoId: 'karaoke0000', kind: 'UPLOAD', title: 'Radiohead - Paranoid Android (Karaoke)', channel: 'Radiohead', durationMs: 383_000 }),
      candidate({ videoId: 'cover000000', title: 'Paranoid Android', channel: 'Sweet Little Band', durationMs: 383_000 }),
      candidate({ videoId: 'live0000000', title: 'Paranoid Android (Live)', channel: 'Radiohead', durationMs: 383_000 }),
      candidate({ videoId: 'liveat00000', title: 'Paranoid Android - Live at Glastonbury', channel: 'Radiohead', durationMs: 383_000 }),
      candidate({ videoId: 'tribute0000', kind: 'UPLOAD', title: 'Radiohead - Paranoid Android', channel: 'Radiotape Radiohead tribute band', durationMs: 383_000 }),
    ];
    const result = scoreCandidates(paranoid, [...versions, official]);
    expect(result.chosen?.videoId).toBe('official000');
    for (const version of versions) expect(scoreCandidate(paranoid, version).passed).toBe(false);
  });

  it('lets a live take pass only when the album itself is live', () => {
    const live = candidate({ videoId: 'live0000000', title: 'Paranoid Android (Live)', channel: 'Radiohead', durationMs: 383_000 });
    expect(scoreCandidate(paranoid, live).passed).toBe(false);
    expect(scoreCandidate({ ...paranoid, albumTitle: 'Live at Glastonbury' }, live).passed).toBe(true);
  });

  it('rejects a reversed or pitch-shifted upload by a look-alike channel', () => {
    const sunKing: TrackQuery = { artistName: 'The Beatles', trackTitle: 'Sun King', albumTitle: 'Abbey Road', durationMs: 146_000 };
    for (const fake of [
      candidate({ videoId: 'reversed000', kind: 'UPLOAD', title: 'Sun King Reversed', channel: 'The Beatles Reversed', durationMs: 146_000 }),
      candidate({ videoId: 'pitched0000', kind: 'UPLOAD', title: 'The Beatles | Sun King [432HZ/HQ]', channel: 'Maxy', durationMs: 146_000 }),
    ]) {
      expect(scoreCandidate(sunKing, fake).passed).toBe(false);
    }
  });

  it('never passes an upload by another account that only names the artist in its title', () => {
    const reupload = candidate({ videoId: 'reupload000', kind: 'UPLOAD', title: 'Radiohead - Paranoid Android', channel: 'ExoArchive', durationMs: 383_000 });
    expect(scoreCandidate(paranoid, reupload).passed).toBe(false);
  });

  it('never chooses a candidate outside the hand-labelled answers anywhere in the corpus', () => {
    const wrong = corpus.flatMap((entry) => {
      const { chosen } = scoreCandidates(entry.track, entry.candidates);
      return chosen && !entry.acceptable.includes(chosen.videoId)
        ? [`${entry.track.trackTitle}: ${chosen.title} (${chosen.channel})`]
        : [];
    });
    expect(wrong).toEqual([]);
  });
});

describe('scoreCandidates: a track whose official upload sits on a VIDEO result is matched', () => {
  it('matches the official audio video when YouTube Music has no song result', () => {
    const track: TrackQuery = { artistName: 'Soda Stereo', trackTitle: 'Sueles dejarme solo', albumTitle: 'Canción animal', durationMs: 229_000 };
    const result = scoreCandidates(track, [
      candidate({ videoId: 'upload00000', kind: 'UPLOAD', title: 'Soda Stereo - Sueles Dejarme Solo (letra)', channel: 'Letras', durationMs: 229_000 }),
      candidate({ videoId: 'video000000', kind: 'VIDEO', title: 'Sueles Dejarme Solo (Official Audio)', channel: 'Soda Stereo', durationMs: 229_500 }),
    ]);
    expect(result.chosen?.videoId).toBe('video000000');
  });

  it('matches a VEVO-style channel name as the artist', () => {
    const track: TrackQuery = { artistName: 'The Beatles', trackTitle: 'Come Together', albumTitle: 'Abbey Road', durationMs: 260_000 };
    const vevo = candidate({ videoId: 'vevo0000000', kind: 'VIDEO', title: 'The Beatles - Come Together', channel: 'TheBeatlesVEVO', durationMs: 260_000 });
    expect(scoreCandidate(track, vevo).passed).toBe(true);
  });

  it('matches every corpus track whose only answer left is an official video within the tolerance', () => {
    const missed = corpus.flatMap((entry) => {
      const videos = entry.candidates.filter((c) => c.kind !== 'SONG');
      const reachable = videos.filter(
        (c) =>
          entry.acceptable.includes(c.videoId) &&
          c.durationMs !== null &&
          entry.track.durationMs !== null &&
          Math.abs(c.durationMs - entry.track.durationMs) <= durationToleranceMs(entry.track.durationMs),
      );
      if (reachable.length === 0) return [];
      const { chosen } = scoreCandidates(entry.track, videos);
      return chosen && entry.acceptable.includes(chosen.videoId) ? [] : [entry.track.trackTitle];
    });
    expect(missed).toEqual([]);
  });
});

describe('scoreCandidates: a remaster suffix never sinks a correct match', () => {
  const cases: Array<[TrackQuery, string]> = [
    [{ artistName: 'The Beatles', trackTitle: 'Here Comes the Sun', albumTitle: 'Abbey Road', durationMs: 186_000 }, 'Here Comes The Sun (Remastered 2009)'],
    [{ artistName: 'The Beatles', trackTitle: 'Here Comes the Sun', albumTitle: 'Abbey Road', durationMs: 186_000 }, 'Here Comes the Sun - Remastered 2009'],
    [{ artistName: 'The Beatles', trackTitle: 'Come Together', albumTitle: 'Abbey Road', durationMs: 260_000 }, 'Come Together [Remastered 2011]'],
    [{ artistName: 'The Beatles', trackTitle: 'Oh! Darling', albumTitle: 'Abbey Road', durationMs: 207_000 }, 'Oh! Darling (2019 Mix)'],
    [{ artistName: 'Pink Floyd', trackTitle: 'Brain Damage', albumTitle: 'The Dark Side of the Moon', durationMs: 230_000 }, 'Brain Damage (2023 Remaster)'],
    [{ artistName: 'Soda Stereo', trackTitle: 'Canción animal', albumTitle: 'Canción animal', durationMs: 249_000 }, 'Canción Animal (Remasterizado 2007)'],
    [{ artistName: 'Queen', trackTitle: 'Bohemian Rhapsody', albumTitle: 'A Night at the Opera', durationMs: 354_000 }, 'Bohemian Rhapsody (Remastered 2011) (Official Audio)'],
  ];

  for (const [track, title] of cases) {
    it(`passes "${title}" for "${track.trackTitle}"`, () => {
      const scored = scoreCandidate(track, candidate({ videoId: 'remaster000', title, channel: track.artistName, durationMs: track.durationMs }));
      expect(scored.passed).toBe(true);
      expect(scored.score).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
    });
  }

  it('matches every Abbey Road track in the corpus, where every song result carries a remaster suffix', () => {
    const abbeyRoad = corpus.filter((entry) => entry.track.albumTitle === 'Abbey Road');
    expect(abbeyRoad.length).toBeGreaterThan(10);
    const missed = abbeyRoad.filter((entry) => {
      const { chosen } = scoreCandidates(entry.track, entry.candidates);
      return !chosen || !entry.acceptable.includes(chosen.videoId);
    });
    expect(missed.map((entry) => entry.track.trackTitle)).toEqual([]);
  });
});

describe('scoreCandidates: normalization and ranking', () => {
  it('ignores accents, typographic apostrophes and feat. clauses', () => {
    const track: TrackQuery = { artistName: 'The Beatles', trackTitle: 'Maxwell’s Silver Hammer', albumTitle: 'Abbey Road', durationMs: 207_000 };
    expect(scoreCandidate(track, candidate({ videoId: 'apostrophe0', title: "Maxwell's Silver Hammer", channel: 'The Beatles', durationMs: 208_000 })).passed).toBe(true);
    const accented: TrackQuery = { artistName: 'Charly García', trackTitle: 'No soy un extraño', albumTitle: 'Clics modernos', durationMs: 198_000 };
    expect(scoreCandidate(accented, candidate({ videoId: 'accents0000', title: 'No Soy Un Extrano (feat. Someone)', channel: 'Charly Garcia', durationMs: 196_000 })).passed).toBe(true);
  });

  it('refuses a candidate outside max(3 s, 2 %) of the track duration', () => {
    expect(durationToleranceMs(100_000)).toBe(3_000);
    expect(durationToleranceMs(400_000)).toBe(8_000);
    expect(scoreCandidate(paranoid, { ...official, durationMs: 383_000 + 7_660 }).passed).toBe(true);
    expect(scoreCandidate(paranoid, { ...official, durationMs: 383_000 + 7_700 }).passed).toBe(false);
  });

  it('matches on title and artist alone when the track has no duration', () => {
    expect(scoreCandidate({ ...paranoid, durationMs: null }, { ...official, durationMs: null }).passed).toBe(true);
  });

  it('prefers SONG over VIDEO over UPLOAD at an equal score', () => {
    const same = { title: 'Paranoid Android', channel: 'Radiohead', durationMs: 383_000 };
    const result = scoreCandidates(paranoid, [
      candidate({ videoId: 'upload00000', kind: 'UPLOAD', ...same }),
      candidate({ videoId: 'video000000', kind: 'VIDEO', ...same }),
      candidate({ videoId: 'song0000000', kind: 'SONG', ...same }),
    ]);
    expect(result.candidates.map((c) => c.kind)).toEqual(['SONG', 'VIDEO', 'UPLOAD']);
    expect(result.chosen?.videoId).toBe('song0000000');
  });

  it(`keeps at most ${MAX_KEPT_CANDIDATES} candidates, passing ones first, with scores in 0..1`, () => {
    const entry = corpus.find((e) => e.candidates.length > MAX_KEPT_CANDIDATES)!;
    const result = scoreCandidates(entry.track, entry.candidates);
    expect(result.candidates).toHaveLength(MAX_KEPT_CANDIDATES);
    expect(result.chosen).toBe(result.candidates[0]);
    for (const scored of result.candidates) {
      expect(scored.score).toBeGreaterThanOrEqual(0);
      expect(scored.score).toBeLessThanOrEqual(1);
    }
  });

  it('reports no choice, but keeps the candidates, when nothing passes', () => {
    const result = scoreCandidates(paranoid, [
      candidate({ videoId: 'cover000000', title: 'Paranoid Android', channel: 'Sweet Little Band', durationMs: 368_000 }),
    ]);
    expect(result.chosen).toBeNull();
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].passed).toBe(false);
  });
});
