export const EMBED_TRACK_LIMIT = 100;

const NEXT_DATA =
  /<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/;
const TRACK_URI = /^spotify:track:([0-9A-Za-z]{22})$/;
const ENTITY_PATH = 'props.pageProps.state.data.entity';

export interface EmbedEntry {
  spotifyTrackId: string;
  title: string;
  artistLine: string;
  durationMs: number | null;
}

export interface EmbedPlaylist {
  name: string;
  ownerName: string | null;
  coverUrl: string | null;
  entries: EmbedEntry[];
  possiblyTruncated: boolean;
}

// Spec 129, NFR-1
export class EmbedShapeError extends Error {
  constructor(readonly field: string) {
    super(`Spotify embed shape: missing ${field}`);
    this.name = 'EmbedShapeError';
  }
}

// Spec 129, NFR-2
export class EmbedNotFoundError extends Error {
  constructor() {
    super('Spotify embed: playlist not found');
    this.name = 'EmbedNotFoundError';
  }
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function object(value: unknown, field: string): Json {
  if (!isObject(value)) throw new EmbedShapeError(field);
  return value;
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '')
    throw new EmbedShapeError(field);
  return value;
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function optionalDuration(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : null;
}

function coverUrl(coverArt: unknown): string | null {
  if (!isObject(coverArt) || !Array.isArray(coverArt.sources)) return null;
  let best: { url: string; width: number } | null = null;
  for (const source of coverArt.sources) {
    if (!isObject(source)) continue;
    const url = optionalText(source.url);
    if (url === null || !url.startsWith('https://')) continue;
    const width = typeof source.width === 'number' ? source.width : 0;
    if (best === null || width > best.width) best = { url, width };
  }
  return best?.url ?? null;
}

function entry(raw: unknown, field: string): EmbedEntry {
  const item = object(raw, field);
  const uri = typeof item.uri === 'string' ? TRACK_URI.exec(item.uri) : null;
  if (!uri) throw new EmbedShapeError(`${field}.uri`);
  return {
    spotifyTrackId: uri[1],
    title: text(item.title, `${field}.title`),
    artistLine: text(item.subtitle, `${field}.subtitle`),
    durationMs: optionalDuration(item.duration),
  };
}

function nextData(html: string): Json {
  const match = NEXT_DATA.exec(html);
  if (!match) throw new EmbedShapeError('__NEXT_DATA__');
  try {
    return object(JSON.parse(match[1]), '__NEXT_DATA__');
  } catch (error) {
    if (error instanceof EmbedShapeError) throw error;
    throw new EmbedShapeError('__NEXT_DATA__');
  }
}

// Spec 129, NFR-1 REQ-2 REQ-3
export function parseEmbedPage(html: string): EmbedPlaylist {
  const data = nextData(html);
  const props = object(data.props, 'props');
  const pageProps = object(props.pageProps, 'props.pageProps');
  if (pageProps.status === 404) throw new EmbedNotFoundError();

  const state = object(pageProps.state, 'props.pageProps.state');
  const stateData = object(state.data, 'props.pageProps.state.data');
  const entity = object(stateData.entity, ENTITY_PATH);
  if (entity.type !== 'playlist')
    throw new EmbedShapeError(`${ENTITY_PATH}.type`);
  if (entity.isPlayable === false) throw new EmbedNotFoundError();

  const name = text(entity.name, `${ENTITY_PATH}.name`);
  if (!Array.isArray(entity.trackList))
    throw new EmbedShapeError(`${ENTITY_PATH}.trackList`);
  const entries = entity.trackList.map((raw, index) =>
    entry(raw, `${ENTITY_PATH}.trackList[${index}]`),
  );

  return {
    name,
    ownerName: optionalText(entity.subtitle),
    coverUrl: coverUrl(entity.coverArt),
    entries,
    possiblyTruncated: entries.length === EMBED_TRACK_LIMIT,
  };
}
