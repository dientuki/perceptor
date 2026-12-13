import { DiscogsRawArtistCredit, DiscogsRawTrack } from './types';

export interface DiscogsTrack {
  discNumber: number;
  position: number;
  title: string;
  durationMs: number | null;
  artists: DiscogsRawArtistCredit[];
}

export interface DiscogsTracklist {
  tracks: DiscogsTrack[];
  collision: boolean;
}

interface Entry {
  position: string;
  title: string;
  durationMs: number | null;
  artists: DiscogsRawArtistCredit[];
}

const VIDEO = /^(dvd|bd|blu-?ray|vhs)/i;
const SUB_TRACK = /^(.*\d)\.?[a-z]$/;
const PLAIN = /^(\d+)\.?$/;
const DISC_TRACK = /^(?:cd)?\s*(\d+)\s*[-.]\s*(\d+)\.?$/i;
const CD_TRACK = /^cd[-.\s]?(\d+)$/i;
const VINYL_SIDE = /^[a-z]{1,2}[-.]?\d*$/i;

export function durationMs(value: string | undefined): number | null {
  const match = /^(?:(\d+):)?(\d{1,3}):(\d{2})$/.exec(value?.trim() ?? '');
  if (!match) return null;
  const [, hours = '0', minutes, seconds] = match;
  const total = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  return total > 0 ? total * 1000 : null;
}

function entry(raw: DiscogsRawTrack): Entry {
  return {
    position: raw.position?.trim() ?? '',
    title: raw.title.trim(),
    durationMs: durationMs(raw.duration),
    artists: raw.artists ?? [],
  };
}

function sum(durations: (number | null)[]): number | null {
  return durations.every((d): d is number => d !== null)
    ? durations.reduce((total, d) => total + d, 0)
    : null;
}

// Spec 140, REQ-8
function fold(entries: Entry[], parent: Entry | null): Entry[] {
  const folded: Entry[] = [];
  const groups = new Map<string, Entry[]>();
  for (const item of entries) {
    const base = SUB_TRACK.exec(item.position)?.[1];
    if (base === undefined) {
      folded.push(item);
      continue;
    }
    const group = groups.get(base);
    if (group) {
      group.push(item);
      continue;
    }
    groups.set(base, [item]);
    folded.push({ ...item, position: base });
  }
  return folded.map((item) => {
    const group = groups.get(item.position);
    if (!group) return item;
    return {
      position: item.position,
      title: parent?.title || group.map((g) => g.title).join(' / '),
      durationMs: parent?.durationMs ?? sum(group.map((g) => g.durationMs)),
      artists: parent?.artists.length ? parent.artists : group[0].artists,
    };
  });
}

function entriesOf(tracklist: DiscogsRawTrack[]): Entry[] {
  const entries: Entry[] = [];
  let loose: Entry[] = [];
  const flush = () => {
    entries.push(...fold(loose, null));
    loose = [];
  };
  for (const raw of tracklist) {
    if (raw.type_ === 'heading') continue;
    if (raw.type_ === 'index' || raw.sub_tracks?.length) {
      flush();
      const subTracks = (raw.sub_tracks ?? []).filter(
        (sub) => sub.type_ !== 'heading',
      );
      entries.push(...fold(subTracks.map(entry), entry(raw)));
      continue;
    }
    loose.push(entry(raw));
  }
  flush();
  return entries.filter((item) => !VIDEO.test(item.position));
}

// Spec 140, REQ-8
export function parseTracklist(tracklist: DiscogsRawTrack[]): DiscogsTracklist {
  const entries = entriesOf(tracklist);
  const seen = new Set<string>();
  const perDisc = new Map<number, number>();
  let collision = false;

  const tracks = entries.map((item): DiscogsTrack => {
    let discNumber = 1;
    let position: number;
    const discTrack = DISC_TRACK.exec(item.position);
    const single = PLAIN.exec(item.position) ?? CD_TRACK.exec(item.position);
    if (discTrack) {
      discNumber = Number(discTrack[1]);
      position = Number(discTrack[2]);
    } else if (single) {
      position = Number(single[1]);
    } else {
      if (item.position !== '' && !VINYL_SIDE.test(item.position))
        collision = true;
      position = (perDisc.get(discNumber) ?? 0) + 1;
    }
    perDisc.set(discNumber, (perDisc.get(discNumber) ?? 0) + 1);
    const key = `${discNumber}:${position}`;
    if (seen.has(key)) collision = true;
    seen.add(key);
    const { title, durationMs: duration, artists } = item;
    return { discNumber, position, title, durationMs: duration, artists };
  });

  if (!collision) return { tracks, collision };
  return {
    tracks: tracks.map((track, index) => ({
      ...track,
      discNumber: 1,
      position: index + 1,
    })),
    collision,
  };
}
