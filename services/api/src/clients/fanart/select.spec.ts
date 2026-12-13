import { mostLiked, selectArtistImages } from './select';

const img = (name: string, likes: string, host = 'assets.fanart.tv') => ({
  id: name,
  url: `https://${host}/fanart/${name}.png`,
  likes,
});
const url = (name: string) => `https://assets.fanart.tv/fanart/${name}.png`;

// This suite exists because the choice among fanart.tv's images is invisible
// once made: a band shown with its old low-resolution logo, a less-liked
// photo, or a URL on a host `web` refuses to render (which throws at render
// rather than falling back) would all be stored and shown with no error
// anywhere.
// Spec 130, REQ-3 NFR-5
describe('selectArtistImages', () => {
  it('prefers hdmusiclogo over musiclogo even with fewer likes', () => {
    expect(
      selectArtistImages({
        hdmusiclogo: [img('hd', '0')],
        musiclogo: [img('sd', '40')],
      }).logo,
    ).toBe(url('hd'));
  });

  it('falls back to the most liked musiclogo when there is no hdmusiclogo', () => {
    expect(
      selectArtistImages({
        musiclogo: [img('a', '1'), img('b', '7'), img('c', '3')],
      }).logo,
    ).toBe(url('b'));
  });

  it('falls back to musiclogo when every hdmusiclogo is on a disallowed host', () => {
    expect(
      selectArtistImages({
        hdmusiclogo: [img('hd', '9', 'evil.example')],
        musiclogo: [img('sd', '1')],
      }).logo,
    ).toBe(url('sd'));
  });

  it('takes the thumb from artistthumb by the same rule', () => {
    expect(
      selectArtistImages({ artistthumb: [img('t1', '2'), img('t2', '5')] }),
    ).toEqual({
      logo: null,
      thumb: url('t2'),
    });
  });

  it('returns null for both kinds on an empty or absent list', () => {
    expect(
      selectArtistImages({ hdmusiclogo: [], musiclogo: [], artistthumb: [] }),
    ).toEqual({
      logo: null,
      thumb: null,
    });
    expect(selectArtistImages({})).toEqual({ logo: null, thumb: null });
  });
});

describe('mostLiked', () => {
  it('compares likes as numbers, not strings', () => {
    expect(mostLiked([img('nine', '9'), img('ten', '10')])).toBe(url('ten'));
  });

  it('gives a tie to the first listed', () => {
    expect(mostLiked([img('first', '4'), img('second', '4')])).toBe(
      url('first'),
    );
  });

  it('counts unparseable likes as zero', () => {
    expect(mostLiked([img('junk', 'many'), img('one', '1')])).toBe(url('one'));
    expect(mostLiked([img('junk', 'many'), img('zero', '0')])).toBe(
      url('junk'),
    );
  });

  it('skips an http URL and an entry with no url', () => {
    expect(
      mostLiked([
        { id: 'x', url: 'http://assets.fanart.tv/fanart/x.png', likes: '99' },
        { id: 'y', likes: '50' },
        img('ok', '0'),
      ]),
    ).toBe(url('ok'));
  });

  it('returns null for a list with nothing usable', () => {
    expect(mostLiked([img('bad', '5', 'example.com')])).toBeNull();
    expect(mostLiked(undefined)).toBeNull();
  });
});
