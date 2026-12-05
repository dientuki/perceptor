// Defends the whole ffmpeg argument-building chain — buildFfmpegCommand and
// the three rule functions in params.ts — against the failure this service
// makes silently: a track selected wrong, a language dropped, an argument
// lost. FFmpeg still exits 0, the ProcessJob still reports COMPLETED, and the
// file lands in the library with the wrong audio or the wrong subtitles, with
// no error in any log (Constitution, Article IX).
//
// Each case in ../../ffmpeg is the verbatim ffprobe output of a real file
// plus the exact command it must produce. Adding a case is adding a JSON
// file: nothing here is edited, and no factory helper transcribes a stream by
// hand — which is what used to lose the one field that mattered.

import { type AudioVariantResolution, NO_AUDIO_VARIANTS, relabelLatinAsSpanish } from './variants';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildFfmpegCommand } from './buildCommand';
import { KeyedError } from '../i18n/keyed-error';
import { CONTENT_KIND_VALUES, type ContentKind } from '../encode/content-kind';
import type { CompressionResolution } from '../encode/compression-resolution';
import type { SubtitleFormat } from '../encode/subtitle-formats';

const CASES_DIR = join(__dirname, '..', '..', 'ffmpeg');

const SEEDED_TRACK_TITLES: Record<string, string> = {
  spa: 'Español',
  eng: 'English',
  por: 'Português',
  jpn: '日本語',
  kor: '한국어',
  fre: 'Français',
  ger: 'Deutsch',
  ita: 'Italiano',
  chi: '中文',
  rus: 'Русский',
  hin: 'हिन्दी',
  ara: 'العربية',
  swe: 'Svenska',
  dan: 'Dansk',
  dut: 'Nederlands',
  nor: 'Norsk',
  pol: 'Polski',
  tur: 'Türkçe',
  tha: 'ไทย',
  cze: 'Čeština',
};

type CaseInput = {
  file: string;
  output: string;
  allowedAudioLanguagesIso3: string[];
  allowedAudioLanguageTags?: string[];
  allowedSubtitleLanguagesIso3: string[];
  allowedSubtitleLanguageTags?: string[];
  allowedSubtitleFormats?: SubtitleFormat[];
  originalLanguageIso3: string;
  contentKind: ContentKind;
  compressionResolution?: CompressionResolution;
  containerTitle: string;
  sourceTag: string;
  trackTitles?: Record<string, string>;
  audioVariants?: { tags: Record<string, string>; duplicates: number[] };
  allowMissingOriginalAudio?: boolean;
};

type Case = {
  title: string;
  input: CaseInput;
  ffprobe: unknown;
  ffmpeg?: string[];
  throws?: string;
};

type LoadedCase = { fileName: string; parsed: Case };

function fail(fileName: string, problem: string): never {
  throw new Error(`ffmpeg case "${fileName}": ${problem}`);
}

function validate(fileName: string, raw: unknown): Case {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    fail(fileName, 'must be a JSON object');
  }

  const value = raw as Record<string, unknown>;

  if (typeof value.title !== 'string' || value.title.trim() === '') {
    fail(fileName, 'is missing a non-empty "title"');
  }

  const input = value.input;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    fail(fileName, 'is missing an "input" object');
  }

  const {
    file,
    output,
    allowedAudioLanguagesIso3,
    allowedAudioLanguageTags,
    allowedSubtitleLanguagesIso3,
    allowedSubtitleLanguageTags,
    originalLanguageIso3,
    contentKind,
    containerTitle,
    sourceTag,
    trackTitles,
    audioVariants,
    allowMissingOriginalAudio,
  } = input as Record<string, unknown>;

  if (typeof file !== 'string') fail(fileName, 'input.file must be a string');
  if (typeof output !== 'string') fail(fileName, 'input.output must be a string');
  if (
    !Array.isArray(allowedAudioLanguagesIso3) ||
    allowedAudioLanguagesIso3.some((lang) => typeof lang !== 'string')
  ) {
    fail(fileName, 'input.allowedAudioLanguagesIso3 must be an array of strings');
  }
  if (
    allowedAudioLanguageTags !== undefined &&
    (!Array.isArray(allowedAudioLanguageTags) ||
      allowedAudioLanguageTags.some((tag) => typeof tag !== 'string'))
  ) {
    fail(fileName, 'input.allowedAudioLanguageTags must be an array of strings when present');
  }
  if (
    !Array.isArray(allowedSubtitleLanguagesIso3) ||
    allowedSubtitleLanguagesIso3.some((lang) => typeof lang !== 'string')
  ) {
    fail(fileName, 'input.allowedSubtitleLanguagesIso3 must be an array of strings');
  }
  if (
    allowedSubtitleLanguageTags !== undefined &&
    (!Array.isArray(allowedSubtitleLanguageTags) ||
      allowedSubtitleLanguageTags.some((tag) => typeof tag !== 'string'))
  ) {
    fail(fileName, 'input.allowedSubtitleLanguageTags must be an array of strings when present');
  }
  if (typeof originalLanguageIso3 !== 'string') {
    fail(fileName, 'input.originalLanguageIso3 must be a string');
  }
  // Spec 057, NFR-7
  if (
    typeof contentKind !== 'string' ||
    !(CONTENT_KIND_VALUES as readonly string[]).includes(contentKind)
  ) {
    fail(
      fileName,
      `input.contentKind must be one of ${CONTENT_KIND_VALUES.join(', ')} (got ${JSON.stringify(contentKind)})`,
    );
  }
  if (typeof containerTitle !== 'string') fail(fileName, 'input.containerTitle must be a string');
  if (typeof sourceTag !== 'string') fail(fileName, 'input.sourceTag must be a string');
  if (
    trackTitles !== undefined &&
    (typeof trackTitles !== 'object' ||
      trackTitles === null ||
      Array.isArray(trackTitles) ||
      Object.values(trackTitles as Record<string, unknown>).some((title) => typeof title !== 'string'))
  ) {
    fail(fileName, 'input.trackTitles must be an object of strings when present');
  }
  if (audioVariants !== undefined) {
    const candidate = audioVariants as Record<string, unknown>;
    const tags = candidate?.tags as Record<string, unknown> | undefined;
    const duplicates = candidate?.duplicates;
    if (
      typeof tags !== 'object' ||
      tags === null ||
      Array.isArray(tags) ||
      Object.entries(tags).some(([index, tag]) => !Number.isInteger(Number(index)) || typeof tag !== 'string') ||
      !Array.isArray(duplicates) ||
      duplicates.some((index) => !Number.isInteger(index))
    ) {
      fail(
        fileName,
        'input.audioVariants must be { tags: { "<index>": "<tag>" }, duplicates: [<index>] } when present',
      );
    }
  }

  // Spec 137, REQ-6
  if (allowMissingOriginalAudio !== undefined && typeof allowMissingOriginalAudio !== 'boolean') {
    fail(fileName, 'input.allowMissingOriginalAudio must be a boolean when present');
  }

  const probe = value.ffprobe;
  if (typeof probe !== 'object' || probe === null || !Array.isArray((probe as any).streams)) {
    fail(fileName, 'is missing an "ffprobe" object with a "streams" array');
  }

  const hasCommand = value.ffmpeg !== undefined;
  const hasThrows = value.throws !== undefined;

  if (hasCommand === hasThrows) {
    fail(fileName, 'must declare exactly one of "ffmpeg" or "throws"');
  }
  if (hasCommand && (!Array.isArray(value.ffmpeg) || value.ffmpeg.some((a) => typeof a !== 'string'))) {
    fail(fileName, '"ffmpeg" must be an array of strings');
  }
  if (hasThrows && (typeof value.throws !== 'string' || value.throws.trim() === '')) {
    fail(fileName, '"throws" must be a non-empty error key');
  }

  return value as unknown as Case;
}

function loadCases(): LoadedCase[] {
  let fileNames: string[];

  try {
    fileNames = readdirSync(CASES_DIR)
      .filter((name) => name.endsWith('.json'))
      .sort();
  } catch (error) {
    throw new Error(
      `ffmpeg cases directory ${CASES_DIR} could not be read: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  // A glob that resolved to the wrong place makes vitest report a green run
  // with zero tests, which is the same as having no suite at all.
  if (fileNames.length === 0) {
    throw new Error(`ffmpeg cases directory ${CASES_DIR} holds no .json case`);
  }

  return fileNames.map((fileName) => {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(CASES_DIR, fileName), 'utf8'));
    } catch (error) {
      fail(fileName, `is not valid JSON — ${error instanceof Error ? error.message : String(error)}`);
    }
    return { fileName, parsed: validate(fileName, raw) };
  });
}

// Loading at module scope on purpose: a malformed case fails collection, so
// the suite cannot report green while quietly running fewer cases than the
// directory holds.
const cases = loadCases();

function resolveAudioVariants(input: CaseInput): AudioVariantResolution {
  if (input.audioVariants === undefined) return NO_AUDIO_VARIANTS;
  return {
    tags: new Map(Object.entries(input.audioVariants.tags).map(([index, tag]) => [Number(index), tag])),
    duplicates: new Set(input.audioVariants.duplicates),
  };
}

describe('ffmpeg cases', () => {
  let sampleSeconds: string | undefined;

  beforeEach(() => {
    // buildFfmpegCommand appends "-t <n>" when this is set (see
    // buildCommand.ts). Left in place it would fail every case for a reason
    // that has nothing to do with the rules under test.
    sampleSeconds = process.env.ENCODE_SAMPLE_SECONDS;
    delete process.env.ENCODE_SAMPLE_SECONDS;
  });

  afterEach(() => {
    if (sampleSeconds === undefined) {
      delete process.env.ENCODE_SAMPLE_SECONDS;
    } else {
      process.env.ENCODE_SAMPLE_SECONDS = sampleSeconds;
    }
  });

  it.each(cases)('$fileName — $parsed.title', ({ parsed }) => {
    const { input } = parsed;
    const details = {
      allowedAudioLanguagesIso3: input.allowedAudioLanguagesIso3,
      allowedAudioLanguageTags: input.allowedAudioLanguageTags ?? [],
      allowedSubtitleLanguagesIso3: input.allowedSubtitleLanguagesIso3,
      allowedSubtitleLanguageTags: input.allowedSubtitleLanguageTags ?? [],
      originalLanguageIso3: input.originalLanguageIso3,
      allowedSubtitleFormats: input.allowedSubtitleFormats ?? ['srt', 'mov_text'],
      contentKind: input.contentKind,
      compressionResolution: input.compressionResolution ?? '1080p',
      grainMode: 'OFF' as const,
      year: null,
      isShort: false,
      dubTrimEnabled: false,
      streamEndTrimEnabled: false,
      allowMissingOriginalAudio: input.allowMissingOriginalAudio ?? false,
      mediaSourceId: 1,
      containerTitle: input.containerTitle,
      sourceTag: input.sourceTag,
      trackTitles: input.trackTitles ?? SEEDED_TRACK_TITLES,
    };

    const build = () =>
      buildFfmpegCommand(
        input.file,
        input.output,
        // Spec 137, REQ-2
        relabelLatinAsSpanish(parsed.ffprobe as any),
        details,
        false,
        null,
        new Set(),
        resolveAudioVariants(input),
        new Map(),
      );

    if (parsed.throws !== undefined) {
      let thrown: unknown;
      try {
        build();
      } catch (error) {
        thrown = error;
      }

      expect(thrown, 'expected the case to throw, but a command was built').toBeInstanceOf(
        KeyedError,
      );
      expect((thrown as KeyedError).key).toBe(parsed.throws);
      return;
    }

    expect(build()).toEqual(parsed.ffmpeg);
  });
});
