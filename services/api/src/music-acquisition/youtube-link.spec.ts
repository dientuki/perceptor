import { parseYoutubeVideoId } from './youtube-link';

const ID = 'dQw4w9WgXcQ';

// This suite exists because a pasted link that resolves to the wrong video id fails with no error
// anywhere (Spec 126, REQ-6 AC-6): `setMusicTrackYoutube` accepts it, the music service downloads
// that other video, and the track reads DOWNLOADED with the wrong audio in it. Browsers and share
// buttons decorate links with `&list=`, `si=`, `t=` and `feature=`; a parser that grabs the first
// 11-character run, or the playlist id, picks the wrong one. A lookalike host must resolve to none.
describe('parseYoutubeVideoId', () => {
  it.each([
    ['a bare video id', ID],
    ['a bare id with surrounding spaces', `  ${ID} `],
    ['a youtube.com watch link', `https://www.youtube.com/watch?v=${ID}`],
    [
      'a watch link whose playlist comes first',
      `https://www.youtube.com/watch?list=PLabcdefghijk&v=${ID}`,
    ],
    [
      'a watch link with an index and a start time',
      `https://youtube.com/watch?v=${ID}&list=RDabc&index=3&t=42s`,
    ],
    [
      'a music.youtube.com link with si=',
      `https://music.youtube.com/watch?v=${ID}&si=AbCdEfGhIjKlMnOp`,
    ],
    ['a mobile link', `https://m.youtube.com/watch?v=${ID}&feature=share`],
    [
      'a youtu.be share link with si=',
      `https://youtu.be/${ID}?si=AbCdEfGhIjKlMnOp`,
    ],
    ['a youtu.be link with a start time', `youtu.be/${ID}?t=10`],
    ['a link without a scheme', `music.youtube.com/watch?v=${ID}`],
    ['a shorts link', `https://www.youtube.com/shorts/${ID}`],
    ['an embed link', `https://www.youtube.com/embed/${ID}?start=5`],
  ])('reads the video id from %s', (_label, input) => {
    expect(parseYoutubeVideoId(input)).toBe(ID);
  });

  it.each([
    ['a non-YouTube link', 'https://example.com/x'],
    ['a non-YouTube link carrying v=', `https://example.com/watch?v=${ID}`],
    ['a lookalike host', `https://youtube.com.evil.example/watch?v=${ID}`],
    [
      'a host that only ends in youtube.com',
      `https://notyoutube.com/watch?v=${ID}`,
    ],
    [
      'a playlist link with no video',
      'https://music.youtube.com/playlist?list=OLAK5uy_abcdefghijk',
    ],
    ['a channel page', 'https://www.youtube.com/@someone'],
    ['an id one character short', ID.slice(1)],
    ['an id one character long', `${ID}x`],
    [
      'a watch link whose v= is too long',
      `https://www.youtube.com/watch?v=${ID}x`,
    ],
    ['a javascript: url', `javascript:alert('${ID}')`],
    ['an empty string', ''],
  ])('resolves %s to none', (_label, input) => {
    expect(parseYoutubeVideoId(input)).toBeNull();
  });
});
