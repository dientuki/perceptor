import { isYoutubeNetscapeCookies } from './netscape-cookies';

const line = (...fields: string[]) => fields.join('\t');
const YOUTUBE = line(
  '.youtube.com',
  'TRUE',
  '/',
  'TRUE',
  '1798761600',
  'SAPISID',
  'abc/def',
);
const GOOGLE = line(
  '.google.com',
  'TRUE',
  '/',
  'TRUE',
  '1798761600',
  'SID',
  'xyz',
);
const HEADER =
  '# Netscape HTTP Cookie File\n# This is a generated file! Do not edit.\n\n';

// This suite exists because a cookie file the validator wrongly accepts fails with no error
// anywhere (Spec 126, REQ-14 AC-20): the music settings tab reads "configured", every download sends
// the file to yt-dlp, YouTube still answers with a bot check, and the album row then blames
// expired cookies that were never YouTube's. A browser export of the wrong site, a JSON export, or
// a lookalike domain must be refused, so the cookies stored before stay in place.
describe('isYoutubeNetscapeCookies', () => {
  it('accepts a browser export holding a youtube.com cookie', () => {
    expect(isYoutubeNetscapeCookies(`${HEADER}${GOOGLE}\n${YOUTUBE}\n`)).toBe(
      true,
    );
  });

  it('accepts CRLF line endings, a byte-order mark and an #HttpOnly_ line', () => {
    const httpOnly = `#HttpOnly_${line('.youtube.com', 'TRUE', '/', 'TRUE', '0', 'LOGIN_INFO', 'v')}`;
    expect(
      isYoutubeNetscapeCookies(`﻿${HEADER}${httpOnly}\r\n${GOOGLE}\r\n`),
    ).toBe(true);
  });

  it('accepts a cookie with an empty value', () => {
    expect(
      isYoutubeNetscapeCookies(
        line('www.youtube.com', 'FALSE', '/', 'FALSE', '0', 'PREF', ''),
      ),
    ).toBe(true);
  });

  it('refuses a valid file with no youtube.com cookie', () => {
    expect(isYoutubeNetscapeCookies(`${HEADER}${GOOGLE}\n`)).toBe(false);
  });

  it('refuses a lookalike domain', () => {
    const lookalike = line(
      '.notyoutube.com',
      'TRUE',
      '/',
      'TRUE',
      '0',
      'SID',
      'x',
    );
    const suffixed = line(
      'youtube.com.evil.example',
      'TRUE',
      '/',
      'TRUE',
      '0',
      'SID',
      'x',
    );
    expect(isYoutubeNetscapeCookies(`${lookalike}\n${suffixed}\n`)).toBe(false);
  });

  it('refuses a youtube.com mention that is only in a comment', () => {
    expect(
      isYoutubeNetscapeCookies(`# exported from .youtube.com\n${GOOGLE}\n`),
    ).toBe(false);
  });

  it('refuses a JSON cookie export', () => {
    expect(
      isYoutubeNetscapeCookies(
        JSON.stringify([{ domain: '.youtube.com', name: 'SID', value: 'x' }]),
      ),
    ).toBe(false);
  });

  it('refuses a file with a malformed line beside a valid youtube.com one', () => {
    expect(
      isYoutubeNetscapeCookies(
        `${YOUTUBE}\n.youtube.com TRUE / TRUE 0 SID x\n`,
      ),
    ).toBe(false);
  });

  it('refuses a non-numeric expiry or a bad flag', () => {
    expect(
      isYoutubeNetscapeCookies(
        line('.youtube.com', 'TRUE', '/', 'TRUE', 'never', 'SID', 'x'),
      ),
    ).toBe(false);
    expect(
      isYoutubeNetscapeCookies(
        line('.youtube.com', 'yes', '/', 'TRUE', '0', 'SID', 'x'),
      ),
    ).toBe(false);
  });

  it('refuses a file holding only comments', () => {
    expect(isYoutubeNetscapeCookies(HEADER)).toBe(false);
  });
});
