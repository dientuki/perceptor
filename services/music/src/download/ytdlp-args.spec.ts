// Defends against yt-dlp changing the file behind the service's back, and against cookies that
// never reach it. A post-processing or recode flag in the argv re-encodes or remuxes silently (only
// a bitrate or container that is not YouTube's would show it), a stray user config file can add
// one, and an argv with no --cookies while cookies are configured makes a blocked install look like
// a cookie problem.

import { describe, expect, it } from 'vitest';
import { buildYtDlpArgs, FACTS_PREFIX, PROGRESS_PREFIX } from './ytdlp-args';

const FORBIDDEN = [
  '-x',
  '--extract-audio',
  '--audio-format',
  '--audio-quality',
  '--recode-video',
  '--remux-video',
  '--merge-output-format',
  '--postprocessor-args',
  '--ppa',
  '--use-postprocessor',
  '--exec',
  '--add-metadata',
  '--convert-thumbnails',
  '--convert-subs',
  '--split-chapters',
  '--remove-chapters',
  '--sponsorblock-remove',
  '--force-keyframes-at-cuts',
  '-k',
  '--keep-video',
];

const base = {
  videoId: 'fHiGbolFFGw',
  outputDir: '/downloads/music/Radiohead - OK Computer',
  fileStem: '42',
  cookiesPath: null,
};

const variants = [
  { name: 'without cookies', input: base },
  { name: 'with cookies', input: { ...base, cookiesPath: '/tmp/perceptor-music/cookies-x.txt' } },
];

describe('buildYtDlpArgs', () => {
  for (const { name, input } of variants) {
    it(`carries no post-processing, recode or embed flag (${name})`, () => {
      const args = buildYtDlpArgs(input);
      for (const flag of FORBIDDEN) expect(args).not.toContain(flag);
      expect(args.filter((a) => a.startsWith('--embed-'))).toEqual([]);
      expect(args.filter((a) => /^--(audio|recode|remux|postprocessor)/.test(a))).toEqual([]);
    });

    it(`ignores config files and disables fixups (${name})`, () => {
      const args = buildYtDlpArgs(input);
      expect(args).toContain('--ignore-config');
      expect(args[args.indexOf('--fixup') + 1]).toBe('never');
    });
  }

  it('asks for the best audio-only format, one video, no playlist', () => {
    const args = buildYtDlpArgs(base);
    expect(args[args.indexOf('-f') + 1]).toBe('bestaudio');
    expect(args).toContain('--no-playlist');
    expect(args.slice(-2)).toEqual(['--', 'https://www.youtube.com/watch?v=fHiGbolFFGw']);
  });

  it('passes --cookies with the file exactly when cookies are present', () => {
    expect(buildYtDlpArgs(base)).not.toContain('--cookies');
    const args = buildYtDlpArgs(variants[1].input);
    expect(args.filter((a) => a === '--cookies')).toHaveLength(1);
    expect(args[args.indexOf('--cookies') + 1]).toBe('/tmp/perceptor-music/cookies-x.txt');
  });

  it('keeps progress on even though --print implies --quiet', () => {
    const args = buildYtDlpArgs(base);
    expect(args).toContain('--progress');
    expect(args).toContain('--newline');
    expect(args[args.indexOf('--progress-template') + 1]).toMatch(new RegExp(`^download:${PROGRESS_PREFIX}`));
  });

  it('prints the downloaded format facts after the final move', () => {
    const args = buildYtDlpArgs(base);
    expect(args[args.indexOf('--print') + 1]).toBe(
      `after_move:${FACTS_PREFIX}%(filepath)s|%(ext)s|%(acodec)s|%(abr)s|%(duration)s`,
    );
  });

  it('enables node as the JavaScript runtime', () => {
    const args = buildYtDlpArgs(base);
    expect(args[args.indexOf('--js-runtimes') + 1]).toBe('node');
  });

  it('writes inside outputDir with the extension yt-dlp was served', () => {
    const args = buildYtDlpArgs(base);
    expect(args[args.indexOf('-o') + 1]).toBe('/downloads/music/Radiohead - OK Computer/42.%(ext)s');
  });

  it('escapes a percent sign in the folder so yt-dlp does not read it as a template field', () => {
    const args = buildYtDlpArgs({ ...base, outputDir: '/downloads/music/100% Hits (%(title)s)' });
    expect(args[args.indexOf('-o') + 1]).toBe('/downloads/music/100%% Hits (%%(title)s)/42.%(ext)s');
  });

  it('refuses a video id that is not one, so it can never be read as a flag', () => {
    expect(() => buildYtDlpArgs({ ...base, videoId: '--exec=rm' })).toThrow();
    expect(() => buildYtDlpArgs({ ...base, videoId: 'short' })).toThrow();
  });

  it('refuses a file stem that would leave outputDir', () => {
    expect(() => buildYtDlpArgs({ ...base, fileStem: '../escape' })).toThrow();
    expect(() => buildYtDlpArgs({ ...base, fileStem: '' })).toThrow();
  });
});
