import {
  deriveEpisodeStatus,
  deriveResume,
  deriveShowStatus,
  isDeliveredSource,
  isRaceWinner,
  ResumeInput,
  deriveSourceStatus,
  deriveTitleStatus,
  hasPossession,
  POSSESSION_WHERE,
  isLiftedBySeasonPack,
  cleanupDecision,
  projectJobStatus,
} from './pipeline-status';
import { EncodeStatus, SourceStatus } from '@prisma/client';

// The bug class this defends against: four incompatible status vocabularies collapsing into one
// derivation, wrong. A wrong status here renders as a confident, plausible word on screen — the
// two reported bugs in spec.md (a finished episode reading SCANNED, a downloading film reading
// QUEUED) both shipped with nothing throwing and nothing logging. Each case below is verified,
// by hand, to fail when the single rule it exists to pin down is removed or reordered.
describe('deriveSourceStatus', () => {
  it('resolves a SCANNED source with a COMPLETED job to COMPLETED, not DOWNLOADED (AC-1)', () => {
    // The reported Daredevil bug: rule 2 (all jobs COMPLETED) must be checked before rule 4
    // (no-jobs-and-READY/SCANNED). Deleting or reordering rule 2 after rule 4 falls through to
    // DOWNLOADED here, because rule 4's "no jobs" guard would then never be reached — the case
    // still has a job, so it would instead fall into rule 6 territory. Either mutation breaks it.
    const result = deriveSourceStatus({
      sourceStatus: 'SCANNED',
      jobs: [{ status: 'COMPLETED', progress: 100, encodeSpeed: null }],
      live: null,
    });

    expect(result).toEqual({
      status: 'COMPLETED',
      downloadProgress: 100,
      encodeProgress: 100,
      encodeSpeed: null,
    });
  });

  it('resolves a QUEUED source with a live downloading reading to DOWNLOADING with a percentage (AC-2)', () => {
    // The reported film: rule 5 must read live.state, not fall back to the column. If rule 5
    // stopped reading live.state (e.g. hardcoded to translateSourceStatus(sourceStatus)), this
    // would resolve to QUEUED instead of DOWNLOADING.
    const result = deriveSourceStatus({
      sourceStatus: 'QUEUED',
      jobs: [],
      live: { state: 'DOWNLOADING', progress: 0.37 },
    });

    expect(result).toEqual({
      status: 'DOWNLOADING',
      downloadProgress: 37,
      encodeProgress: null,
      encodeSpeed: null,
    });
  });

  it('floors live download progress instead of rounding it', () => {
    // 99.9% in the torrent client must not read as a finished 100%; 0.29 guards the float
    // error (0.29 * 100 === 28.999999999999996) a bare Math.floor would turn into 28.
    const at = (progress: number) =>
      deriveSourceStatus({
        sourceStatus: 'QUEUED',
        jobs: [],
        live: { state: 'DOWNLOADING', progress },
      }).downloadProgress;

    expect(at(0.999)).toBe(99);
    expect(at(0.29)).toBe(29);
    expect(at(1)).toBe(100);
  });

  it('falls back to the column with null progress when no live reading exists (AC-6)', () => {
    // Spec 043, NFR-4
    const result = deriveSourceStatus({
      sourceStatus: 'QUEUED',
      jobs: [],
      live: null,
    });

    expect(result).toEqual({
      status: 'QUEUED',
      downloadProgress: null,
      encodeProgress: null,
      encodeSpeed: null,
    });
  });

  it('never throws for any combination — the derivation is total', () => {
    expect(() =>
      deriveSourceStatus({
        sourceStatus: 'PENDING',
        jobs: [],
        live: undefined,
      }),
    ).not.toThrow();
  });

  it('takes the mean of three job progresses (100/50/0) with one ENCODING, giving ENCODING at 50 (AC-5)', () => {
    // A season pack is N jobs against one MediaSource; the row represents the pack. If the mean
    // were computed only over "active" jobs (dropping the COMPLETED and WAITING ones) it would
    // read 0 here instead of 50 — this case pins the divisor at the full job set.
    const result = deriveSourceStatus({
      sourceStatus: 'SCANNED',
      jobs: [
        { status: 'COMPLETED', progress: 100, encodeSpeed: null },
        { status: 'ENCODING', progress: 50, encodeSpeed: 1.5 },
        { status: 'WAITING', progress: 0, encodeSpeed: null },
      ],
      live: null,
    });

    expect(result).toEqual({
      status: 'ENCODING',
      downloadProgress: 100,
      encodeProgress: 50,
      encodeSpeed: 1.5,
    });
  });

  it("surfaces the ENCODING job's own speed (REQ-10)", () => {
    // Rule 3, the only rule allowed to return a non-null encodeSpeed. If the field were computed
    // from the whole ACTIVE_ENCODE_STATUSES set (including WAITING/QUEUED jobs with no speed of
    // their own) rather than only jobs actually ENCODING, this would still pass here — the next
    // case is what catches that mutation.
    const result = deriveSourceStatus({
      sourceStatus: 'SCANNED',
      jobs: [{ status: 'ENCODING', progress: 30, encodeSpeed: 1.23 }],
      live: null,
    });

    expect(result.encodeSpeed).toBe(1.23);
  });

  it("never surfaces a COMPLETED job's stale stored speed (REQ-10)", () => {
    // The same job, now COMPLETED, with the exact stored encodeSpeed value untouched — a job that
    // finished still carries whatever multiplier it last wrote. If Rule 2 (or any rule outside
    // Rule 3) read encodeSpeed off the jobs instead of hardcoding null, this would wrongly surface
    // 1.23 forever, even though nothing is encoding any more.
    const result = deriveSourceStatus({
      sourceStatus: 'SCANNED',
      jobs: [{ status: 'COMPLETED', progress: 100, encodeSpeed: 1.23 }],
      live: null,
    });

    expect(result.encodeSpeed).toBeNull();
  });

  it('never surfaces a stale COMPLETED speed beside a WAITING job with none (REQ-10)', () => {
    // A season pack where one episode finished (carrying a stale stored speed) and the next
    // hasn't started encoding yet. The source is still ENCODING overall (Rule 3), but nothing is
    // actively running, so meanEncodeSpeed's filter to job.status === 'ENCODING' must find no
    // candidates and return null, not the completed job's leftover 1.23.
    const result = deriveSourceStatus({
      sourceStatus: 'SCANNED',
      jobs: [
        { status: 'COMPLETED', progress: 100, encodeSpeed: 1.23 },
        { status: 'WAITING', progress: 0, encodeSpeed: null },
      ],
      live: null,
    });

    expect(result.status).toBe('ENCODING');
    expect(result.encodeSpeed).toBeNull();
  });

  it('converts a live progress of 0.42 to 42, not 0.42 and not 4200 (the double-multiply guard)', () => {
    // graphql-contract.md explicitly warns about this: the adapter boundary keeps 0..1, and this
    // function is the only place the *100 conversion happens. Multiplying twice anywhere in the
    // call chain (or nowhere) both fail this exact value.
    const result = deriveSourceStatus({
      sourceStatus: 'QUEUED',
      jobs: [],
      live: { state: 'DOWNLOADING', progress: 0.42 },
    });

    expect(result.downloadProgress).toBe(42);
  });

  it('resolves to ERROR when the source itself is ERROR, ignoring a COMPLETED job (AC-7 building block)', () => {
    const result = deriveSourceStatus({
      sourceStatus: 'ERROR',
      jobs: [{ status: 'COMPLETED', progress: 100, encodeSpeed: null }],
      live: null,
    });

    expect(result.status).toBe('ERROR');
  });

  it('resolves to ERROR when any job is ERROR, even alongside COMPLETED jobs', () => {
    const result = deriveSourceStatus({
      sourceStatus: 'SCANNED',
      jobs: [
        { status: 'COMPLETED', progress: 100, encodeSpeed: null },
        { status: 'ERROR', progress: 0, encodeSpeed: null },
      ],
      live: null,
    });

    expect(result.status).toBe('ERROR');
  });
});

// Spec 089, REQ-2 REQ-3 REQ-4 — the stored status column used to be an input to its own
// derivation, which can only ratchet upward: a source moving QUEUED -> PAUSED never lowered the
// answer, because the column itself (still DOWNLOADING from an earlier read) always won the
// max. Removing the column as an input entirely is what proves the answer can now fall, and a
// title demoted off COMPLETED must not be silently re-promoted by a leftover SCANNED source or
// COMPLETED job either.
describe('deriveTitleStatus', () => {
  const noPossession = { filePath: null, mediaServerPresentAt: null };

  it('falls from DOWNLOADING to PAUSED when the only source pauses — the ratchet this feature removes (REQ-2)', () => {
    // With the old signature this case was impossible to express: the caller had to pass the
    // stale stored status as an input, which would always win the max against the honest PAUSED
    // reading. Seeding at MISSING unconditionally and reading only the live rows is what lets
    // this answer actually go down.
    const downloading = deriveTitleStatus({
      ...noPossession,
      sources: [{ status: 'DOWNLOADING' }],
      jobs: [],
    });
    expect(downloading).toBe('DOWNLOADING');

    const pausedAfter = deriveTitleStatus({
      ...noPossession,
      sources: [{ status: 'PAUSED' }],
      jobs: [],
    });
    expect(pausedAfter).toBe('PAUSED');
  });

  it('reads COMPLETED from filePath alone, before the ladder runs (REQ-3, REQ-4)', () => {
    // Possession must win even against sources/jobs that would otherwise derive something lower
    // — a demoted title's leftover MISSING rows must never fight a real filePath.
    const result = deriveTitleStatus({
      filePath: '/library/movie.mkv',
      mediaServerPresentAt: null,
      sources: [],
      jobs: [],
    });
    expect(result).toBe('COMPLETED');
  });

  it('reads COMPLETED from mediaServerPresentAt alone, with no filePath, no sources and no jobs (REQ-4, AC-8/AC-9)', () => {
    // The case the old `filePath != null` short-circuit could not express: a title the media
    // server holds but Perceptor never downloaded. Without this second possession input the
    // recompute would see identical inputs to a never-acquired title and demote it.
    const result = deriveTitleStatus({
      filePath: null,
      mediaServerPresentAt: new Date('2026-01-01'),
      sources: [],
      jobs: [],
    });
    expect(result).toBe('COMPLETED');
  });

  it('never demotes on a null mediaServerPresentAt alone (NFR-5, AC-11)', () => {
    // A null possession value must mean "this input says nothing" — it must not, by itself,
    // pull a title down. A QUEUED source with no possession at all correctly reads QUEUED, not
    // some demoted value the null supposedly caused.
    const result = deriveTitleStatus({
      filePath: null,
      mediaServerPresentAt: null,
      sources: [{ status: 'QUEUED' }],
      jobs: [],
    });
    expect(result).toBe('QUEUED');
  });

  it('keeps possession from being undermined by a SCANNED source and a COMPLETED job (REQ-17)', () => {
    const result = deriveTitleStatus({
      filePath: '/library/movie.mkv',
      mediaServerPresentAt: null,
      sources: [{ status: 'SCANNED' }],
      jobs: [{ status: 'COMPLETED' }],
    });
    expect(result).toBe('COMPLETED');
  });

  it('does not lift to DOWNLOADED/ENCODING from a SCANNED source or a COMPLETED job with no possession (REQ-17)', () => {
    // These two are explicitly excluded from the ladder, not merely absent from it — this is
    // what keeps a media-server demotion sticking: nothing left over from the pipeline's own
    // finished work can re-promote a title the server no longer holds.
    const result = deriveTitleStatus({
      ...noPossession,
      sources: [{ status: 'SCANNED' }],
      jobs: [{ status: 'COMPLETED' }],
    });
    expect(result).toBe('MISSING');
  });

  it('lifts a SCANNED source with an ENCODING job to ENCODING (REQ-17)', () => {
    expect(
      deriveTitleStatus({
        ...noPossession,
        sources: [{ status: 'SCANNED' }],
        jobs: [{ status: 'ENCODING' }],
      }),
    ).toBe('ENCODING');
  });

  it.each(['WAITING', 'QUEUED'] as const)(
    'lifts a %s job to ENCODING (REQ-17)',
    (status) => {
      expect(
        deriveTitleStatus({ ...noPossession, sources: [], jobs: [{ status }] }),
      ).toBe('ENCODING');
    },
  );

  it('lifts a READY source with no jobs to DOWNLOADED (REQ-17)', () => {
    expect(
      deriveTitleStatus({
        ...noPossession,
        sources: [{ status: 'READY' }],
        jobs: [],
      }),
    ).toBe('DOWNLOADED');
  });

  it('resolves an episode with empty mediaSources and an ENCODING job to ENCODING, not MISSING', () => {
    // The season-pack member: the episode has no MediaSource of its own (the source belongs to
    // the season), only its denormalized processJobs. If the title derivation only looked at
    // sources and ignored the job set, this would wrongly read MISSING.
    const result = deriveTitleStatus({
      ...noPossession,
      sources: [],
      jobs: [{ status: 'ENCODING' }],
    });

    expect(result).toBe('ENCODING');
  });

  it('seeds at MISSING with no possession, no sources and no jobs', () => {
    const result = deriveTitleStatus({
      ...noPossession,
      sources: [],
      jobs: [],
    });
    expect(result).toBe('MISSING');
  });

  it('takes the maximum over several live sources rather than the last one', () => {
    const result = deriveTitleStatus({
      ...noPossession,
      sources: [{ status: 'QUEUED' }, { status: 'DOWNLOADING' }],
      jobs: [],
    });
    expect(result).toBe('DOWNLOADING');
  });
});

// 059-season-pack-acquisition-ui: this predicate is what lets an aired episode with no
// MediaSource of its own read QUEUED/DOWNLOADING/etc. while a season pack targeting it is still
// in flight, and drop back to MISSING once the pack either matches it (SCANNED) or fails
// (ERROR). Get either exclusion wrong and one of two silent bugs ships: an in-flight pack stops
// lifting (an aired episode regresses to MISSING mid-download) or a finished/failed pack keeps
// lifting forever (an episode the pack never matched is stuck showing "in progress" with nothing
// actually happening for it).
describe('isLiftedBySeasonPack', () => {
  const now = new Date('2026-09-16T00:00:00Z');
  const aired = new Date('2026-09-01T00:00:00Z');
  const future = new Date('2026-10-01T00:00:00Z');

  const UNSCANNED_STATUSES: SourceStatus[] = [
    'PENDING',
    'QUEUED',
    'DOWNLOADING',
    'PAUSED',
    'READY',
  ];

  for (const status of UNSCANNED_STATUSES) {
    it(`lifts an aired episode when a season source is ${status}`, () => {
      expect(isLiftedBySeasonPack([{ status }], aired, now)).toBe(true);
    });
  }

  it('does not lift when every season source is SCANNED', () => {
    expect(isLiftedBySeasonPack([{ status: 'SCANNED' }], aired, now)).toBe(
      false,
    );
  });

  it('does not lift when every season source is ERROR', () => {
    expect(isLiftedBySeasonPack([{ status: 'ERROR' }], aired, now)).toBe(false);
  });

  it('does not lift when there are no season sources at all', () => {
    expect(isLiftedBySeasonPack([], aired, now)).toBe(false);
  });

  it('does not lift an episode whose releaseDate is still in the future', () => {
    expect(isLiftedBySeasonPack([{ status: 'DOWNLOADING' }], future, now)).toBe(
      false,
    );
  });

  it('does not lift an episode with a null releaseDate', () => {
    expect(isLiftedBySeasonPack([{ status: 'DOWNLOADING' }], null, now)).toBe(
      false,
    );
  });

  it('lifts an episode whose releaseDate equals now exactly', () => {
    expect(isLiftedBySeasonPack([{ status: 'DOWNLOADING' }], now, now)).toBe(
      true,
    );
  });
});

// The bug class this defends against: the calendar and the show detail page each deriving an
// episode's status and drifting apart. A season-pack lift applied in one reader but not the other
// renders an aired, queued episode as MISSING in one screen and QUEUED in the other, with no error.
describe('deriveEpisodeStatus', () => {
  const now = new Date('2026-09-16T00:00:00Z');
  const aired = new Date('2026-09-01T00:00:00Z');
  const future = new Date('2026-10-01T00:00:00Z');
  const episode = (
    releaseDate: Date | null,
    over: Partial<ReturnType<typeof base>> = {},
  ) => ({
    ...base(releaseDate),
    ...over,
  });
  function base(releaseDate: Date | null) {
    return {
      filePath: null as string | null,
      mediaServerPresentAt: null as Date | null,
      releaseDate,
      mediaSources: [] as { status: SourceStatus }[],
      processJobs: [] as {
        status: 'WAITING' | 'QUEUED' | 'ENCODING' | 'COMPLETED' | 'ERROR';
      }[],
    };
  }

  it('lifts an aired episode to QUEUED while a season pack is in flight', () => {
    expect(
      deriveEpisodeStatus([{ status: 'DOWNLOADING' }], episode(aired), now),
    ).toBe('QUEUED');
  });

  it('leaves an unaired episode MISSING despite an in-flight season pack', () => {
    expect(
      deriveEpisodeStatus([{ status: 'DOWNLOADING' }], episode(future), now),
    ).toBe('MISSING');
  });

  it('lets possession win over a lift when the pack is not in flight', () => {
    expect(
      deriveEpisodeStatus(
        [{ status: 'SCANNED' }],
        episode(aired, { filePath: '/library/ep.mkv' }),
        now,
      ),
    ).toBe('COMPLETED');
  });

  it('lifts nothing when the season sources are SCANNED or ERROR', () => {
    expect(
      deriveEpisodeStatus(
        [{ status: 'SCANNED' }, { status: 'ERROR' }],
        episode(aired),
        now,
      ),
    ).toBe('MISSING');
  });
});

// Spec 089, REQ-11 bug class: an unaired next episode silently holding a series back from
// COMPLETED, or a series with no aired episode reading anything but MISSING. Neither throws.
describe('deriveShowStatus', () => {
  const now = new Date('2026-09-16T00:00:00Z');
  const aired = new Date('2026-09-01T00:00:00Z');
  const future = new Date('2026-10-01T00:00:00Z');

  it('reads COMPLETED when every aired episode is COMPLETED and the next one has not aired (AC-12)', () => {
    const result = deriveShowStatus(
      [
        { status: 'COMPLETED', releaseDate: aired },
        { status: 'COMPLETED', releaseDate: aired },
        { status: 'MISSING', releaseDate: future },
      ],
      now,
    );
    expect(result).toBe('COMPLETED');
  });

  it('reads MISSING when no episode has aired', () => {
    const result = deriveShowStatus(
      [
        { status: 'MISSING', releaseDate: future },
        { status: 'MISSING', releaseDate: null },
      ],
      now,
    );
    expect(result).toBe('MISSING');
  });

  it('reads MISSING when no episode exists at all', () => {
    expect(deriveShowStatus([], now)).toBe('MISSING');
  });

  it('stops reading COMPLETED once an aired episode is not COMPLETED (REQ-12, AC-13)', () => {
    // The transition with no event behind it: the next episode's air date passing with nothing
    // acquired must pull a previously-COMPLETED series back down on the next recompute. The
    // already-COMPLETED episode must not drag the series back up to COMPLETED by itself — it
    // caps at DOWNLOADED, which is exactly what stops "no longer reads COMPLETED" from being
    // trivially true only because of the one MISSING episode outranking nothing.
    const result = deriveShowStatus(
      [
        { status: 'COMPLETED', releaseDate: aired },
        { status: 'MISSING', releaseDate: aired },
      ],
      now,
    );
    expect(result).not.toBe('COMPLETED');
    expect(result).toBe('DOWNLOADED');
  });

  it('takes the maximum over aired episodes when not every one is COMPLETED', () => {
    const result = deriveShowStatus(
      [
        { status: 'DOWNLOADING', releaseDate: aired },
        { status: 'QUEUED', releaseDate: aired },
      ],
      now,
    );
    expect(result).toBe('DOWNLOADING');
  });

  it('surfaces ERROR when an aired episode is ERROR', () => {
    const result = deriveShowStatus(
      [
        { status: 'COMPLETED', releaseDate: aired },
        { status: 'ERROR', releaseDate: aired },
      ],
      now,
    );
    expect(result).toBe('ERROR');
  });
});

// The bug class this defends against: the race arbiter and the Play button disagreeing about who
// won, or a stale error being shown as the last one. Two encodes of one title, a resumable
// replaced source, or a "last error" taken from a healthy job all render plausibly with no error
// anywhere.
describe('isRaceWinner', () => {
  it('counts a READY source as the winner', () => {
    expect(isRaceWinner('READY', [])).toBe(true);
  });

  it('counts a SCANNED source with no jobs as the winner', () => {
    expect(isRaceWinner('SCANNED', [])).toBe(true);
  });

  it('does not count a SCANNED source whose every job failed', () => {
    expect(
      isRaceWinner('SCANNED', [{ status: 'ERROR' }, { status: 'ERROR' }]),
    ).toBe(false);
  });

  it('counts a SCANNED source with a failed job but another still encoding', () => {
    expect(
      isRaceWinner('SCANNED', [{ status: 'ERROR' }, { status: 'ENCODING' }]),
    ).toBe(true);
  });

  it('counts a partial pack with a failed job and a waiting job as the winner', () => {
    expect(
      isRaceWinner('SCANNED', [{ status: 'ERROR' }, { status: 'WAITING' }]),
    ).toBe(true);
  });

  it('counts a SCANNED source with a failed job and a completed job as not the winner', () => {
    expect(
      isRaceWinner('SCANNED', [{ status: 'ERROR' }, { status: 'COMPLETED' }]),
    ).toBe(false);
  });

  it.each(['PENDING', 'QUEUED', 'DOWNLOADING', 'PAUSED', 'ERROR'] as const)(
    'does not count a %s source',
    (status) => {
      expect(isRaceWinner(status, [])).toBe(false);
    },
  );

  // Spec 090, REQ-3
  it('does not count a retired SCANNED source with completed jobs as the winner', () => {
    expect(
      isRaceWinner('SCANNED', [{ status: 'COMPLETED' }], new Date(2026, 0, 1)),
    ).toBe(false);
  });

  it('still counts a non-retired SCANNED source with completed jobs as the winner', () => {
    expect(isRaceWinner('SCANNED', [{ status: 'COMPLETED' }], null)).toBe(true);
  });
});

// This test exists because otherwise a confirmed replacement cancels an encode in flight with
// no error anywhere: treating a source as delivered while a sibling job is still WAITING,
// QUEUED or ENCODING lets a replacement's demotion stop a download or kill an encode the user
// never asked to interrupt (Spec 087, REQ-2 REQ-4).
describe('isDeliveredSource', () => {
  it('counts a SCANNED source whose every job completed as delivered', () => {
    expect(
      isDeliveredSource('SCANNED', [
        { status: 'COMPLETED' },
        { status: 'COMPLETED' },
      ]),
    ).toBe(true);
  });

  it.each(['WAITING', 'QUEUED', 'ENCODING'] as const)(
    'does not count a SCANNED source with a %s job as delivered',
    (status) => {
      expect(
        isDeliveredSource('SCANNED', [{ status: 'COMPLETED' }, { status }]),
      ).toBe(false);
    },
  );

  it('does not count a SCANNED source with no jobs as delivered', () => {
    expect(isDeliveredSource('SCANNED', [])).toBe(false);
  });

  it.each([
    'READY',
    'DOWNLOADING',
    'PAUSED',
    'PENDING',
    'QUEUED',
    'ERROR',
  ] as const)(
    'does not count a %s source as delivered, with or without jobs',
    (status) => {
      expect(isDeliveredSource(status, [])).toBe(false);
      expect(isDeliveredSource(status, [{ status: 'COMPLETED' }])).toBe(false);
    },
  );

  it('does not count a SCANNED source whose every job failed as delivered', () => {
    expect(
      isDeliveredSource('SCANNED', [{ status: 'ERROR' }, { status: 'ERROR' }]),
    ).toBe(false);
  });

  // Spec 090, REQ-3
  it('does not count a retired SCANNED source with completed jobs as delivered', () => {
    expect(
      isDeliveredSource(
        'SCANNED',
        [{ status: 'COMPLETED' }],
        new Date(2026, 0, 1),
      ),
    ).toBe(false);
  });

  it('still counts a non-retired SCANNED source with completed jobs as delivered', () => {
    expect(isDeliveredSource('SCANNED', [{ status: 'COMPLETED' }], null)).toBe(
      true,
    );
  });
});

describe('deriveResume', () => {
  const t = (n: number) => new Date(2026, 0, 1, 0, 0, n);
  const source = (
    over: Partial<ResumeInput['source']> = {},
  ): ResumeInput['source'] => ({
    status: 'SCANNED',
    infoHash: 'abc',
    downloadPath: '/d',
    errorKey: null,
    errorParams: null,
    errorMessage: null,
    updatedAt: t(0),
    ...over,
  });
  const job = (
    over: Partial<ResumeInput['jobs'][number]> = {},
  ): ResumeInput['jobs'][number] => ({
    status: 'ERROR',
    errorKey: 'error.encode.ffmpeg_failed',
    errorParams: '{"a":1}',
    errorMessage: 'boom',
    updatedAt: t(1),
    ...over,
  });
  const input = (over: Partial<ResumeInput> = {}): ResumeInput => ({
    status: 'ERROR',
    source: source(),
    jobs: [job()],
    liveState: null,
    siblings: [],
    ...over,
  });

  it('reports nothing and refuses retry when the derived status is not ERROR', () => {
    expect(deriveResume(input({ status: 'COMPLETED' }))).toEqual({
      lastError: null,
      retryable: false,
      refusalKey: null,
    });
  });

  it('ignores a COMPLETED job and picks the ERROR job as the last error', () => {
    const result = deriveResume(
      input({
        jobs: [
          job({
            status: 'COMPLETED',
            errorKey: 'error.stale',
            updatedAt: t(9),
          }),
          job({ updatedAt: t(2) }),
        ],
      }),
    );
    expect(result.lastError).toEqual({
      stage: 'ENCODE',
      key: 'error.encode.ffmpeg_failed',
      params: '{"a":1}',
      message: 'boom',
    });
    expect(result.retryable).toBe(true);
  });

  it('picks the most recent of a source error and a job error', () => {
    const result = deriveResume(
      input({
        source: source({
          status: 'ERROR',
          errorKey: 'error.source.scan_no_video',
          errorMessage: 'none',
          updatedAt: t(5),
        }),
        jobs: [job({ updatedAt: t(3) })],
      }),
    );
    expect(result.lastError?.stage).toBe('SCAN');
    expect(result.lastError?.key).toBe('error.source.scan_no_video');
  });

  it('maps a replaced source error to REPLACED and refuses it', () => {
    const result = deriveResume(
      input({
        source: source({
          status: 'ERROR',
          errorKey: 'error.source.replaced',
          errorMessage: 'r',
        }),
        jobs: [],
      }),
    );
    expect(result.lastError?.stage).toBe('REPLACED');
    expect(result.retryable).toBe(false);
    expect(result.refusalKey).toBe('error.download.retry_replaced');
  });

  it('maps a replaced key on a job to REPLACED', () => {
    const result = deriveResume(
      input({ jobs: [job({ errorKey: 'error.source.replaced' })] }),
    );
    expect(result.lastError?.stage).toBe('REPLACED');
    expect(result.refusalKey).toBe('error.download.retry_replaced');
  });

  it('maps no_download_path to DOWNLOAD and refuses it as unavailable', () => {
    const result = deriveResume(
      input({
        source: source({
          status: 'ERROR',
          errorKey: 'error.source.no_download_path',
          errorMessage: 'x',
        }),
        jobs: [],
      }),
    );
    expect(result.lastError?.stage).toBe('DOWNLOAD');
    expect(result.refusalKey).toBe('error.download.retry_unavailable');
  });

  it('maps a stored torrent_client_error to DOWNLOAD and keeps it retryable', () => {
    const result = deriveResume(
      input({
        source: source({
          status: 'ERROR',
          errorKey: 'error.download.torrent_client_error',
          errorParams: '{"state":"error"}',
          errorMessage: 'x',
        }),
        jobs: [],
      }),
    );
    expect(result.lastError?.stage).toBe('DOWNLOAD');
    expect(result.retryable).toBe(true);
  });

  it('refuses a SCAN-stage error when the source has no download path', () => {
    const result = deriveResume(
      input({
        source: source({
          status: 'ERROR',
          errorKey: 'error.source.scan_no_video',
          errorMessage: 'x',
          downloadPath: null,
        }),
        jobs: [],
      }),
    );
    expect(result.refusalKey).toBe('error.download.retry_unavailable');
  });

  it('falls back to scan_failed with the message as detail for a null source key', () => {
    const result = deriveResume(
      input({
        source: source({ status: 'ERROR', errorMessage: 'legacy text' }),
        jobs: [],
      }),
    );
    expect(result.lastError).toEqual({
      stage: 'SCAN',
      key: 'error.source.scan_failed',
      params: '{"detail":"legacy text"}',
      message: 'legacy text',
    });
  });

  it('falls back to encode.unexpected with the message as detail for a null job key', () => {
    const result = deriveResume(
      input({
        jobs: [job({ errorKey: null, errorParams: null, errorMessage: 'old' })],
      }),
    );
    expect(result.lastError).toEqual({
      stage: 'ENCODE',
      key: 'error.encode.unexpected',
      params: '{"detail":"old"}',
      message: 'old',
    });
  });

  it('synthesises a torrent_client_error from a live error state with no stored error', () => {
    const result = deriveResume(
      input({
        source: source({ status: 'DOWNLOADING' }),
        jobs: [],
        liveState: 'missingFiles',
      }),
    );
    expect(result.lastError?.stage).toBe('DOWNLOAD');
    expect(result.lastError?.key).toBe('error.download.torrent_client_error');
    expect(result.lastError?.params).toBe('{"state":"missingFiles"}');
    expect(result.lastError?.message).toContain('missingFiles');
    expect(result.retryable).toBe(true);
  });

  it('refuses a DOWNLOAD-stage live error when the source has no infoHash', () => {
    const result = deriveResume(
      input({
        source: source({ status: 'DOWNLOADING', infoHash: null }),
        jobs: [],
        liveState: 'error',
      }),
    );
    expect(result.refusalKey).toBe('error.download.retry_unavailable');
  });

  it('refuses as superseded when a sibling is the race winner, before checking availability', () => {
    const result = deriveResume(
      input({
        source: source({
          status: 'ERROR',
          errorKey: 'error.source.no_download_path',
          errorMessage: 'x',
        }),
        jobs: [],
        siblings: [{ status: 'READY', jobs: [] }],
      }),
    );
    expect(result.refusalKey).toBe('error.download.retry_superseded');
  });

  it('refuses REPLACED before superseded when both apply', () => {
    const result = deriveResume(
      input({
        jobs: [job({ errorKey: 'error.source.replaced' })],
        siblings: [{ status: 'READY', jobs: [] }],
      }),
    );
    expect(result.refusalKey).toBe('error.download.retry_replaced');
  });

  // Spec 090, REQ-3
  it('does not refuse as superseded when the only qualifying sibling is retired', () => {
    const result = deriveResume(
      input({
        siblings: [
          {
            status: 'SCANNED',
            jobs: [{ status: 'COMPLETED' }],
            retiredAt: new Date(2026, 0, 1),
          },
        ],
      }),
    );
    expect(result.refusalKey).not.toBe('error.download.retry_superseded');
  });

  it('does not treat a sibling whose encodes all failed as a winner', () => {
    const result = deriveResume(
      input({ siblings: [{ status: 'SCANNED', jobs: [{ status: 'ERROR' }] }] }),
    );
    expect(result.retryable).toBe(true);
  });
});

// Spec 089, REQ-15 REQ-16 — possession used to short-circuit the derivation, so a title being
// replaced kept reading COMPLETED for the whole encode: the badge hid work the downloads queue
// was showing, and nothing threw. Each case pins one way the new rule can be wrong silently:
// ignoring an in-flight job, counting a failed or finished replacement as work, or lifting a
// possessed episode from a pack it should not follow.
describe('possession with a replacement in flight', () => {
  const possessed = {
    filePath: '/library/movie.mkv',
    mediaServerPresentAt: null,
  };

  // Spec 089, REQ-15 AC-20
  it.each(['ENCODING', 'QUEUED', 'WAITING'] as const)(
    'reads ENCODING for a possessed target with a %s job',
    (status) => {
      expect(
        deriveTitleStatus({ ...possessed, sources: [], jobs: [{ status }] }),
      ).toBe('ENCODING');
    },
  );

  // Spec 089, REQ-15 AC-20
  it('reads DOWNLOADING for a possessed target with a DOWNLOADING source', () => {
    expect(
      deriveTitleStatus({
        ...possessed,
        sources: [{ status: 'DOWNLOADING' }],
        jobs: [],
      }),
    ).toBe('DOWNLOADING');
  });

  // Spec 089, REQ-15 AC-21
  it('keeps COMPLETED when the only source or job is ERROR', () => {
    expect(
      deriveTitleStatus({
        ...possessed,
        sources: [{ status: 'ERROR' }],
        jobs: [],
      }),
    ).toBe('COMPLETED');
    expect(
      deriveTitleStatus({
        ...possessed,
        sources: [],
        jobs: [{ status: 'ERROR' }],
      }),
    ).toBe('COMPLETED');
  });

  // Spec 089, REQ-15 AC-21
  it('keeps COMPLETED for a SCANNED source with a COMPLETED job', () => {
    expect(
      deriveTitleStatus({
        ...possessed,
        sources: [{ status: 'SCANNED' }],
        jobs: [{ status: 'COMPLETED' }],
      }),
    ).toBe('COMPLETED');
  });

  // Spec 089, REQ-15
  it('reads the media-server-only possession the same way', () => {
    const serverOnly = {
      filePath: null,
      mediaServerPresentAt: new Date('2026-01-01'),
    };
    expect(
      deriveTitleStatus({
        ...serverOnly,
        sources: [{ status: 'SCANNED' }],
        jobs: [{ status: 'QUEUED' }],
      }),
    ).toBe('ENCODING');
  });

  describe('episodes under a season pack', () => {
    const now = new Date('2026-09-16T00:00:00Z');
    const aired = new Date('2026-09-01T00:00:00Z');
    const future = new Date('2026-10-01T00:00:00Z');
    const episode = (releaseDate: Date | null) => ({
      ...possessed,
      releaseDate,
      mediaSources: [] as { status: SourceStatus }[],
      processJobs: [] as {
        status: 'WAITING' | 'QUEUED' | 'ENCODING' | 'COMPLETED' | 'ERROR';
      }[],
    });

    // Spec 089, REQ-15 AC-24
    it('reads DOWNLOADING for a possessed aired episode under a transferring pack', () => {
      expect(
        deriveEpisodeStatus([{ status: 'DOWNLOADING' }], episode(aired), now),
      ).toBe('DOWNLOADING');
    });

    // Spec 089, REQ-15 AC-24
    it('reads PAUSED for a possessed aired episode under a paused pack', () => {
      expect(
        deriveEpisodeStatus([{ status: 'PAUSED' }], episode(aired), now),
      ).toBe('PAUSED');
    });

    // Spec 089, REQ-15 AC-24
    it('keeps COMPLETED for a possessed unaired episode under a transferring pack', () => {
      expect(
        deriveEpisodeStatus([{ status: 'DOWNLOADING' }], episode(future), now),
      ).toBe('COMPLETED');
    });

    // Spec 089, REQ-15 AC-24
    it('keeps COMPLETED for a possessed episode under an ERROR pack', () => {
      expect(
        deriveEpisodeStatus([{ status: 'ERROR' }], episode(aired), now),
      ).toBe('COMPLETED');
    });

    // Spec 089, REQ-13
    it('still lifts an unpossessed aired episode to the synthetic QUEUED, not the pack status', () => {
      expect(
        deriveEpisodeStatus(
          [{ status: 'DOWNLOADING' }],
          { ...episode(aired), filePath: null },
          now,
        ),
      ).toBe('QUEUED');
    });
  });

  // Spec 089, REQ-15 REQ-11
  it('reads ENCODING for a series with one ENCODING episode and the rest COMPLETED', () => {
    const aired = new Date('2026-09-01T00:00:00Z');
    expect(
      deriveShowStatus(
        [
          { status: 'COMPLETED', releaseDate: aired },
          { status: 'ENCODING', releaseDate: aired },
        ],
        new Date('2026-09-16T00:00:00Z'),
      ),
    ).toBe('ENCODING');
  });
});

// Spec 089, REQ-16 — the predicate and its Prisma form are two spellings of one test; if they
// drift, a guard counting rows in SQL and a guard testing a loaded row disagree with no error.
describe('hasPossession', () => {
  it('is true for either column alone and false for neither', () => {
    expect(
      hasPossession({ filePath: '/a.mkv', mediaServerPresentAt: null }),
    ).toBe(true);
    expect(
      hasPossession({ filePath: null, mediaServerPresentAt: new Date() }),
    ).toBe(true);
    expect(hasPossession({ filePath: null, mediaServerPresentAt: null })).toBe(
      false,
    );
  });

  it('exposes a where fragment over the same two columns', () => {
    expect(POSSESSION_WHERE).toEqual({
      OR: [
        { filePath: { not: null } },
        { mediaServerPresentAt: { not: null } },
      ],
    });
  });
});

// Spec 095. The silent failures: a parent reading ERROR while sibling encodes still run, a
// fully discarded source winning its target's race (turning real siblings into losers), and
// cleanup never running or never deleting once a file has been discarded. None of these throws.
describe('per-file derivation (095)', () => {
  const job = (status: EncodeStatus, progress = 0) => ({
    status,
    progress,
    encodeSpeed: null,
  });
  const derive = (jobs: ReturnType<typeof job>[]) =>
    deriveSourceStatus({ sourceStatus: 'SCANNED', jobs, live: null });

  it('reads ENCODING while a job is active even if another job is ERROR', () => {
    // Fails if the job-ERROR rule is checked before the active rule.
    expect(derive([job('ERROR'), job('ENCODING', 40)]).status).toBe('ENCODING');
  });

  it('reads ERROR when a job failed and none is active', () => {
    expect(derive([job('ERROR'), job('COMPLETED', 100)]).status).toBe('ERROR');
  });

  it('reads DISCARDED when every job is discarded, with no progress', () => {
    expect(derive([job('DISCARDED'), job('DISCARDED')])).toEqual({
      status: 'DISCARDED',
      downloadProgress: null,
      encodeProgress: null,
      encodeSpeed: null,
    });
  });

  it('reads COMPLETED when jobs are COMPLETED and DISCARDED', () => {
    expect(derive([job('COMPLETED', 100), job('DISCARDED')]).status).toBe(
      'COMPLETED',
    );
  });

  it('excludes discarded jobs from progress and counts ERROR as 0 and COMPLETED as 100', () => {
    const result = derive([
      job('COMPLETED', 100),
      job('ERROR', 77),
      job('ENCODING', 50),
      job('DISCARDED', 90),
    ]);
    expect(result.encodeProgress).toBe(50);
  });

  it('does not let a discarded SCANNED source win the race', () => {
    expect(
      isRaceWinner('SCANNED', [
        { status: 'DISCARDED' },
        { status: 'DISCARDED' },
      ]),
    ).toBe(false);
    expect(
      isRaceWinner('SCANNED', [
        { status: 'COMPLETED' },
        { status: 'DISCARDED' },
      ]),
    ).toBe(true);
  });

  it('counts COMPLETED plus DISCARDED as a delivered source', () => {
    expect(
      isDeliveredSource('SCANNED', [
        { status: 'COMPLETED' },
        { status: 'DISCARDED' },
      ]),
    ).toBe(true);
    expect(isDeliveredSource('SCANNED', [{ status: 'DISCARDED' }])).toBe(false);
  });

  it('cleans up fully when jobs are COMPLETED and DISCARDED with no unmatched files', () => {
    expect(
      cleanupDecision(
        [{ status: 'COMPLETED' }, { status: 'DISCARDED' }],
        false,
      ),
    ).toEqual({
      removeTorrent: true,
      deleteDownloadPath: true,
    });
  });

  it('cleans up nothing while a job is still active', () => {
    expect(
      cleanupDecision([{ status: 'ENCODING' }, { status: 'DISCARDED' }], false),
    ).toEqual({
      removeTorrent: false,
      deleteDownloadPath: false,
    });
  });

  it('removes the torrent but keeps the folder when a job ended ERROR', () => {
    expect(
      cleanupDecision([{ status: 'COMPLETED' }, { status: 'ERROR' }], false),
    ).toEqual({
      removeTorrent: true,
      deleteDownloadPath: false,
    });
  });

  it('projects WAITING as QUEUED and leaves the rest alone', () => {
    expect(projectJobStatus('WAITING')).toBe('QUEUED');
    expect(projectJobStatus('DISCARDED')).toBe('DISCARDED');
  });
});

// Spec 097. The silent failures: a stopped film reading MISSING (the acquisition sweeps attach another
// release), a stopped source still winning the race (siblings stay refused and a stopped bad release
// blocks the title forever), a stopped pack counted as delivered (the loser sweep skips it) and the
// torrent removed while a stopped file still needs its input. None of these throws.
describe('stopped encodes (097)', () => {
  const job = (status: EncodeStatus, progress = 0) => ({
    status,
    progress,
    encodeSpeed: null,
  });
  const derive = (jobs: ReturnType<typeof job>[]) =>
    deriveSourceStatus({ sourceStatus: 'SCANNED', jobs, live: null });

  it('reads PAUSED, with no speed, when jobs are STOPPED and none is active or ERROR', () => {
    expect(derive([job('COMPLETED', 100), job('STOPPED', 60)])).toEqual({
      status: 'PAUSED',
      downloadProgress: 100,
      encodeProgress: 50,
      encodeSpeed: null,
    });
  });

  it('reads ENCODING while a job is active even if another is STOPPED', () => {
    expect(derive([job('STOPPED'), job('QUEUED')]).status).toBe('ENCODING');
  });

  it('reads ERROR when a job failed, even with a STOPPED sibling', () => {
    expect(derive([job('ERROR'), job('STOPPED')]).status).toBe('ERROR');
  });

  it('counts a STOPPED job as 0 progress', () => {
    expect(
      derive([job('STOPPED', 90), job('COMPLETED', 100)]).encodeProgress,
    ).toBe(50);
  });

  it('reads a title with a SCANNED source, a STOPPED job and no file as PAUSED, not MISSING', () => {
    expect(
      deriveTitleStatus({
        filePath: null,
        mediaServerPresentAt: null,
        sources: [{ status: 'SCANNED' }],
        jobs: [{ status: 'STOPPED' }],
      }),
    ).toBe('PAUSED');
  });

  it('gives up the race: SCANNED with STOPPED and nothing active is not the winner', () => {
    expect(isRaceWinner('SCANNED', [{ status: 'STOPPED' }])).toBe(false);
    expect(
      isRaceWinner('SCANNED', [{ status: 'COMPLETED' }, { status: 'STOPPED' }]),
    ).toBe(false);
    expect(
      isRaceWinner('SCANNED', [{ status: 'STOPPED' }, { status: 'QUEUED' }]),
    ).toBe(true);
  });

  it('does not count COMPLETED plus STOPPED as a delivered source', () => {
    expect(
      isDeliveredSource('SCANNED', [
        { status: 'COMPLETED' },
        { status: 'STOPPED' },
      ]),
    ).toBe(false);
  });

  it('keeps the torrent and the folder while a job is STOPPED', () => {
    expect(
      cleanupDecision([{ status: 'COMPLETED' }, { status: 'STOPPED' }], false),
    ).toEqual({
      removeTorrent: false,
      deleteDownloadPath: false,
    });
  });

  it('exposes STOPPED as PAUSED', () => {
    expect(projectJobStatus('STOPPED')).toBe('PAUSED');
  });
});
