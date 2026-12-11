// Defends against downloading the wrong song, or none, with every status green. A cover, live take
// or karaoke version that outscores the official track is downloaded and reads DOWNLOADED; a track
// whose official upload only exists as a VIDEO result reads no_match although YouTube has it; a
// "(Remastered 2009)" suffix that sinks a correct match sends a whole remastered catalog to the
// correction dialog. The corpus under fixtures/matching/ is real YouTube Music search results,
// labelled by hand.

import { describe, expect, it } from 'vitest';
import { loadMatchingFixtures } from '../../scripts/matching-fixture';
import type { SearchCandidate, TrackQuery } from './candidate';
import {
  durationToleranceMs,
  MAX_KEPT_CANDIDATES,
  MATCH_THRESHOLD,
  plausibleRecord,
  scoreCandidate,
  scoreCandidates,
  shortAlbumName,
} from './score';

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
          c.kind === 'VIDEO' &&
          entry.acceptable.includes(c.videoId) &&
          c.durationMs !== null &&
          entry.track.durationMs !== null &&
          Math.abs(c.durationMs - entry.track.durationMs) <= durationToleranceMs(entry.track.durationMs, c.kind),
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

  it('refuses a VIDEO or UPLOAD outside max(3 s, 2 %) of the track duration', () => {
    expect(durationToleranceMs(100_000, 'VIDEO')).toBe(3_000);
    expect(durationToleranceMs(400_000, 'UPLOAD')).toBe(8_000);
    const video = { ...official, kind: 'VIDEO' as const };
    expect(scoreCandidate(paranoid, { ...video, durationMs: 383_000 + 7_660 }).passed).toBe(true);
    expect(scoreCandidate(paranoid, { ...video, durationMs: 383_000 + 7_700 }).passed).toBe(false);
  });

  it('refuses a SONG outside max(8 s, 4 %) of the track duration', () => {
    expect(durationToleranceMs(100_000, 'SONG')).toBe(8_000);
    expect(durationToleranceMs(400_000, 'SONG')).toBe(16_000);
    expect(scoreCandidate(paranoid, { ...official, durationMs: 383_000 + 15_320 }).passed).toBe(true);
    expect(scoreCandidate(paranoid, { ...official, durationMs: 383_000 + 15_400 }).passed).toBe(false);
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

describe('scoreCandidates: concept-album titles, numbering, articles and typos still match (spec 139)', () => {
  const dreamTheater = (trackTitle: string, durationMs = 300_000): TrackQuery => ({
    artistName: 'Dream Theater',
    trackTitle,
    albumTitle: 'Metropolis Pt. 2: Scenes From a Memory',
    durationMs,
  });
  const song = (title: string, durationMs = 300_000) =>
    candidate({ videoId: 'dreamthtr00', title, channel: 'Dream Theater', durationMs });

  it('matches a hierarchical MusicBrainz title against its tail', () => {
    expect(scoreCandidate(dreamTheater('Act I: Scene One: Regression'), song('Scene One: Regression')).passed).toBe(true);
    expect(scoreCandidate(dreamTheater('Act II: Scene Six: I. Home'), song('Scene Six: Home')).passed).toBe(true);
  });

  it('treats Part I, Pt. 1, Pt. I and Part 1 as the same number, and never picks Pt. 2 for Part I', () => {
    const track = dreamTheater('In the Presence of Enemies, Part I', 540_000);
    for (const title of ['In the Presence of Enemies, Pt. 1', 'In the Presence of Enemies, Pt. I', 'In the Presence of Enemies, Part 1']) {
      expect(scoreCandidate(track, song(title, 540_000)).passed).toBe(true);
    }
    expect(scoreCandidate(track, song('In the Presence of Enemies, Pt. 2', 998_000)).passed).toBe(false);
    const result = scoreCandidates(track, [
      candidate({ videoId: 'enemiespt2x', title: 'In the Presence of Enemies, Pt. 2', channel: 'Dream Theater', durationMs: 998_000 }),
      candidate({ videoId: 'enemiespt1x', title: 'In the Presence of Enemies, Pt. 1', channel: 'Dream Theater', durationMs: 540_000 }),
    ]);
    expect(result.chosen?.videoId).toBe('enemiespt1x');
  });

  it('keeps passing the three tracks a list-marker rule alone would regress', () => {
    for (const title of [
      'Act I: Scene Two: I. Overture 1928',
      'Act I: Scene Two: II. Strange Deja Vu',
      'Act II: Scene Seven: II. One Last Time',
    ]) {
      expect(scoreCandidate(dreamTheater(title), song(title)).passed).toBe(true);
      const tail = title.split(': ').slice(1).join(': ');
      expect(scoreCandidate(dreamTheater(title), song(tail)).passed).toBe(true);
    }
  });

  it('keeps a bare pronoun I that is not a list marker', () => {
    const track: TrackQuery = { artistName: 'The Beatles', trackTitle: 'I Want You', albumTitle: 'Abbey Road', durationMs: 467_000 };
    expect(scoreCandidate(track, candidate({ videoId: 'wantyou0000', title: 'Want You', channel: 'The Beatles', durationMs: 467_000 })).passed).toBe(false);
    expect(scoreCandidate(track, candidate({ videoId: 'wantyou0001', title: "I Want You (She's So Heavy)", channel: 'The Beatles', durationMs: 467_000 })).passed).toBe(true);
  });

  it('ignores a leading article on either side, never one elsewhere', () => {
    expect(scoreCandidate(dreamTheater('The Ytse Jam'), song('Ytse Jam')).passed).toBe(true);
    expect(scoreCandidate(dreamTheater('Ytse Jam'), song('The Ytse Jam')).passed).toBe(true);
    expect(scoreCandidate(dreamTheater('Through the Night'), song('Through Night')).passed).toBe(false);
  });

  it('forgives one edit in a word of five letters or more, never in a shorter one', () => {
    expect(scoreCandidate(dreamTheater('Act I: Scene Three: I. Throug My Words'), song('Scene Three: Through My Words')).passed).toBe(true);
    expect(scoreCandidate(dreamTheater('Throug My Words'), song('Through My Words')).passed).toBe(true);
    expect(scoreCandidate(dreamTheater('Rain Song'), song('Rail Song')).passed).toBe(false);
  });
});

describe('scoreCandidates: a SONG result gets a wider duration window than a VIDEO (spec 139)', () => {
  const aerodynamic: TrackQuery = { artistName: 'Daft Punk', trackTitle: 'Aerodynamic', albumTitle: 'Discovery', durationMs: 207_533 };
  const result = (kind: SearchCandidate['kind'], durationMs: number) =>
    candidate({ videoId: 'aerodynam00', kind, title: 'Aerodynamic', channel: 'Daft Punk', durationMs });

  it('passes a SONG 5.5 s off a 207 s track and refuses a VIDEO with the same offset', () => {
    expect(scoreCandidate(aerodynamic, result('SONG', 213_000)).passed).toBe(true);
    expect(scoreCandidate(aerodynamic, result('VIDEO', 213_000)).passed).toBe(false);
  });

  it('passes a SONG of a track whose MusicBrainz duration is rounded to the minute', () => {
    const gift: TrackQuery = { artistName: 'Dream Theater', trackTitle: 'The Gift of Music', albumTitle: 'The Astonishing', durationMs: 240_000 };
    expect(scoreCandidate(gift, candidate({ videoId: 'giftmusic00', title: 'The Gift of Music', channel: 'Dream Theater', durationMs: 248_000 })).passed).toBe(true);
  });
});

describe('scoreCandidates: a SONG on the track\'s own album gets a wider, still bounded, window (spec 139 0.3.0)', () => {
  const lookingGlass: TrackQuery = {
    artistName: 'Avantasia',
    trackTitle: 'The Looking Glass',
    albumTitle: 'The Metal Opera Part II',
    durationMs: 276_893,
  };
  const glass = (album: string | null, durationMs = 293_000) =>
    candidate({ videoId: 'lookglass00', title: 'The Looking Glass', channel: 'Avantasia', durationMs, album });

  it('passes a SONG 16 s off when YouTube files it under the same album, numbering written differently', () => {
    expect(scoreCandidate(lookingGlass, glass('The Metal Opera, Pt. 2')).passed).toBe(true);
  });

  it('refuses the same SONG with no album, or filed under another album', () => {
    expect(scoreCandidate(lookingGlass, glass(null)).passed).toBe(false);
    expect(scoreCandidate(lookingGlass, glass('The Metal Opera')).passed).toBe(false);
    expect(scoreCandidate(lookingGlass, glass('The Metal Opera, Pt. 1')).passed).toBe(false);
  });

  it('never widens a VIDEO, whatever album it claims', () => {
    const video = { ...glass('The Metal Opera, Pt. 2'), kind: 'VIDEO' as const };
    expect(scoreCandidate(lookingGlass, video).passed).toBe(false);
  });

  it('still refuses the other part of a two-part song on the same album', () => {
    const enemiesOne: TrackQuery = {
      artistName: 'Dream Theater',
      trackTitle: 'In the Presence of Enemies, Part 1',
      albumTitle: 'Systematic Chaos',
      durationMs: 540_000,
    };
    const partTwo = candidate({
      videoId: 'enemiestwo0',
      title: 'In the Presence of Enemies, Pt. 2',
      channel: 'Dream Theater',
      durationMs: 999_000,
      album: 'Systematic Chaos',
    });
    expect(scoreCandidate(enemiesOne, partTwo).passed).toBe(false);
  });

  it('widens the SONG window to 8 % only on the same album', () => {
    expect(durationToleranceMs(300_000, 'SONG', undefined, true)).toBe(24_000);
    expect(durationToleranceMs(300_000, 'SONG')).toBe(12_000);
  });
});

describe('scoreCandidates: a live recording is matched only when MusicBrainz says it is live (spec 139)', () => {
  const liveTrack = (recordingDisambiguation: string | null): TrackQuery => ({
    artistName: 'Dream Theater',
    trackTitle: 'Metropolis Part I',
    albumTitle: 'Score: 20th Anniversary World Tour',
    durationMs: 600_000,
    recordingDisambiguation,
  });
  const liveAt = candidate({
    videoId: 'liveradio00',
    title: 'Metropolis Part I (Live at Radio City Music Hall)',
    channel: 'Dream Theater',
    durationMs: 601_000,
  });

  it('passes a (Live at …) candidate when the disambiguation says live', () => {
    expect(scoreCandidate(liveTrack('live, 2006-04-01: Radio City Music Hall, New York City, NY, USA'), liveAt).passed).toBe(true);
  });

  it('refuses the same candidate with no disambiguation, null or empty', () => {
    expect(scoreCandidate(liveTrack(null), liveAt).passed).toBe(false);
    expect(scoreCandidate(liveTrack(''), liveAt).passed).toBe(false);
    expect(scoreCandidate({ ...liveTrack(null), recordingDisambiguation: undefined }, liveAt).passed).toBe(false);
  });

  it('allows only the markers the disambiguation names', () => {
    const acoustic = candidate({ videoId: 'acoustic000', title: 'Metropolis Part I (Live Acoustic)', channel: 'Dream Theater', durationMs: 601_000 });
    expect(scoreCandidate(liveTrack('live, 2006-04-01'), acoustic).passed).toBe(false);
  });
});

describe('scoreCandidates: a named mix is another version, a year or stereo mix is not (spec 139 0.5.0)', () => {
  const track: TrackQuery = {
    artistName: 'Whitney Houston',
    trackTitle: 'It Isn’t, It Wasn’t, It Ain’t Never Gonna Be',
    albumTitle: 'I Will Always Love You: The Best Of Whitney Houston',
    durationMs: 290_600,
  };
  const mixed = (suffix: string) =>
    candidate({ videoId: 'namedmix000', title: `It Isn't, It Wasn't, It Ain't Never Gonna Be ${suffix}`, channel: 'Whitney Houston', durationMs: 293_000 });

  it('refuses a named mix the track does not name', () => {
    for (const suffix of ['(Hip Hop Radio Mix)', '(House Radio Mix)', '(Club Mix)', '(Extended Mix)', '(Dance Mix)', '(Dub Mix)']) {
      expect(scoreCandidate(track, mixed(suffix)).passed, suffix).toBe(false);
    }
  });

  it('accepts the mix the track title, album or disambiguation names', () => {
    const title = { ...track, trackTitle: `${track.trackTitle} (Radio Mix)` };
    expect(scoreCandidate(title, mixed('(Radio Mix)')).passed).toBe(true);
    expect(scoreCandidate({ ...track, recordingDisambiguation: 'radio mix' }, mixed('(Radio Mix)')).passed).toBe(true);
    expect(scoreCandidate(title, mixed('(Club Mix)')).passed).toBe(false);
  });

  it('keeps passing a year mix, a stereo or mono mix, a bare mix and a radio edit', () => {
    for (const suffix of ['(2019 Mix)', '(Stereo Mix)', '(Mono Mix)', '(Mix)', '(Radio Edit)']) {
      expect(scoreCandidate(track, mixed(suffix)).passed, suffix).toBe(true);
    }
  });
});

describe('scoreCandidates: a guest credit in the title counts as the artist (spec 139 0.5.0)', () => {
  const duet: TrackQuery = {
    artistName: 'Whitney Houston',
    trackTitle: 'It Isn’t, It Wasn’t, It Ain’t Never Gonna Be',
    albumTitle: 'I Will Always Love You: The Best Of Whitney Houston',
    durationMs: 290_600,
  };
  const aretha = (suffix: string) =>
    candidate({ videoId: 'IZhd9nU5iqo', title: `It Isn't, It Wasn't, It Ain't Never Gonna Be ${suffix}`, channel: 'Aretha Franklin', durationMs: 290_000 });

  it('passes another artist\'s result that features the track artist', () => {
    expect(scoreCandidate(duet, aretha('(Album Edit) (feat. Whitney Houston)')).passed).toBe(true);
  });

  it('fails the same title without the clause on artist', () => {
    expect(scoreCandidate(duet, aretha('(Album Edit)')).passed).toBe(false);
  });

  it('reads trailing, square-bracketed, with and multi-name clauses', () => {
    for (const suffix of [
      'feat. Whitney Houston',
      '[ft. Whitney Houston]',
      '(featuring Whitney Houston)',
      '(with Whitney Houston)',
      'ft Whitney Houston - Remastered',
      '(feat. Cissy Houston & Whitney Houston)',
      '(feat. Cissy Houston, Whitney Houston)',
      '(feat. Cissy Houston and Whitney Houston)',
    ]) {
      expect(scoreCandidate(duet, aretha(suffix)).passed, suffix).toBe(true);
    }
  });

  it('keeps an artist whose own name holds an ampersand', () => {
    const track: TrackQuery = { artistName: 'Simon & Garfunkel', trackTitle: 'The Boxer', albumTitle: 'Bridge over Troubled Water', durationMs: 308_000 };
    const guest = candidate({ videoId: 'boxerfeat00', title: 'The Boxer (feat. Simon & Garfunkel)', channel: 'Someone Else', durationMs: 308_000 });
    expect(scoreCandidate(track, guest).passed).toBe(true);
  });

  it('never reads (With Lyrics) or another guest as the track artist', () => {
    expect(scoreCandidate(duet, aretha('(With Lyrics)')).passed).toBe(false);
    expect(scoreCandidate(duet, aretha('(feat. Cissy Houston)')).passed).toBe(false);
  });

  it('still refuses a live take or a named mix featuring the track artist', () => {
    expect(scoreCandidate(duet, aretha('(Live) (feat. Whitney Houston)')).passed).toBe(false);
    expect(scoreCandidate(duet, aretha('(House Radio Mix) (feat. Whitney Houston)')).passed).toBe(false);
  });
});

describe('scoreCandidates: two adjacent letters swapped are one typo (spec 139 0.5.0)', () => {
  const vomitron = (trackTitle: string): TrackQuery => ({
    artistName: 'Vomitron',
    trackTitle,
    albumTitle: 'No NES for the Wicked (Reset)',
    durationMs: 200_000,
  });
  const song = (title: string) => candidate({ videoId: 'vomitron000', title, channel: 'Vomitron', durationMs: 200_000 });

  it('scores Bradinksy as the same title as Bradinsky', () => {
    const swapped = scoreCandidate(vomitron('Bradinksy'), song('Bradinsky'));
    expect(swapped.passed).toBe(true);
    expect(swapped.score).toBe(scoreCandidate(vomitron('Bradinsky'), song('Bradinsky')).score);
  });

  it('never forgives a swap in a four-letter word', () => {
    expect(scoreCandidate(vomitron('Form'), song('From')).passed).toBe(false);
  });

  it('never forgives two edits', () => {
    for (const title of ['Bradinksi', 'Rbadinksy', 'Bradiknsy']) {
      expect(scoreCandidate(vomitron('Bradinsky'), song(title)).passed, title).toBe(false);
    }
  });
});

describe('shortAlbumName and plausibleRecord: a compilation year range never hides the record (spec 139 0.5.0)', () => {
  it('strips a trailing year range with whatever joins it to the title', () => {
    for (const title of [
      'The Very Best of UB40: 1980-2000',
      'The Very Best of UB40 1980-2000',
      'The Very Best of UB40 (1980-2000)',
      'The Very Best of UB40 [1980 - 2000]',
      'The Very Best of UB40, 1980–2000',
      'The Very Best of UB40 - 1980–2000',
    ]) {
      expect(shortAlbumName(title), title).toBe('The Very Best of UB40');
    }
  });

  it('keeps a single year, a range that is not trailing and a title that is only a range', () => {
    for (const title of ['Greatest Hits 1999', '1989', '1980-2000', '(1980-2000)', 'The 1980-2000 Collection']) {
      expect(shortAlbumName(title), title).toBe(title);
    }
  });

  it('accepts the record YouTube Music titles without the range, never another one', () => {
    const track: TrackQuery = {
      artistName: 'UB40',
      trackTitle: 'The Earth Dies Screaming',
      albumTitle: 'The Very Best of UB40: 1980-2000',
      durationMs: 278_307,
    };
    expect(plausibleRecord(track, 'The Very Best Of UB40')).toBe(true);
    expect(plausibleRecord(track, 'Labour Of Love')).toBe(false);
    expect(plausibleRecord(track, 'The Very Best Of UB40 (Live)')).toBe(false);
  });
});

// Spec 139, REQ-15 REQ-17
describe('scoreCandidates: either the album artist or the track artist passes, re-recordings are another version (spec 139 0.6.0)', () => {
  const find: TrackQuery = {
    artistName: 'Starship',
    trackArtistName: 'Jefferson Starship',
    trackTitle: 'Find Your Way Back',
    albumTitle: 'Greatest Hits (Ten Years and Change 1979-1991)',
    durationMs: 255_000,
  };
  const song = (title: string, channel: string, durationMs = 256_000) =>
    candidate({ videoId: 'x', title, channel, durationMs, kind: 'SONG' });

  it('passes the track artist and the album artist', () => {
    expect(scoreCandidates(find, [song('Find Your Way Back', 'Jefferson Starship')]).chosen).not.toBeNull();
    expect(scoreCandidates(find, [song('Find Your Way Back', 'Starship')]).chosen).not.toBeNull();
  });

  it('fails the track artist without trackArtistName, as before', () => {
    const { trackArtistName: _unused, ...plain } = find;
    expect(scoreCandidates(plain, [song('Find Your Way Back', 'Jefferson Starship')]).chosen).toBeNull();
    expect(scoreCandidates({ ...plain, trackArtistName: '' }, [song('Find Your Way Back', 'Jefferson Starship')]).chosen).toBeNull();
  });

  it('refuses a third artist', () => {
    expect(scoreCandidates(find, [song('Find Your Way Back', 'Journey')]).chosen).toBeNull();
  });

  it('never matches a compilation track under Various Artists', () => {
    const track: TrackQuery = { ...find, artistName: 'Jefferson Starship', trackArtistName: null, compilation: true };
    expect(scoreCandidates(track, [song('Find Your Way Back', 'Various Artists')]).chosen).toBeNull();
    const defensive = { ...track, trackArtistName: 'Various Artists' };
    expect(scoreCandidates(defensive, [song('Find Your Way Back', 'Various Artists')]).chosen).toBeNull();
  });

  it('refuses a re-recording for a track that does not name one, however spelled', () => {
    const sara: TrackQuery = { artistName: 'Starship', trackTitle: 'Sara', albumTitle: 'Greatest Hits', durationMs: 300_000 };
    for (const title of ['Sara (Re-Recorded)', 'Sara (Rerecorded)', 'Sara (Re Recorded)', 'Sara (Re-Record)']) {
      expect(scoreCandidates(sara, [song(title, 'Starship', 300_000)]).chosen, title).toBeNull();
    }
    expect(scoreCandidates(sara, [song('Sara (Remastered)', 'Starship', 300_000)]).chosen).not.toBeNull();
  });

  it('accepts a re-recording spelled another way when the track names it', () => {
    const jane: TrackQuery = { artistName: 'Starship', trackTitle: 'Jane (Re-Recorded)', albumTitle: 'X', durationMs: 200_000 };
    expect(scoreCandidates(jane, [song('Jane (Rerecorded)', 'Starship', 200_000)]).chosen).not.toBeNull();
  });

  it('does not read Record Collection or Recorder as a marker', () => {
    const track: TrackQuery = { artistName: 'Starship', trackTitle: 'Song', albumTitle: 'X', durationMs: 200_000 };
    for (const title of ['Song (Record Collection)', 'Song (Recorder)']) {
      expect(scoreCandidates(track, [song(title, 'Starship', 200_000)]).candidates[0].score, title).toBeGreaterThan(0.4);
    }
    const album: TrackQuery = { ...track, albumTitle: 'Record Collection' };
    expect(scoreCandidates(album, [song('Song', 'Starship', 200_000)]).chosen).not.toBeNull();
  });
});
