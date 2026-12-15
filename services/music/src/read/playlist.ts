import { innertube } from '../match/search';
import { youtubePacer, type Pacer } from '../pacing';
import { PlaylistNotFoundError } from './classify-read-failure';
import { fillMissingIds } from './fill-missing-ids';
import type { PlaylistReadResult, ReadItem } from './to-report';

type Person = { name?: string };
type Thumbs = { contents?: { url: string; width: number }[] } | null;

type ListItem = {
  type?: string;
  id?: string;
  title?: string;
  duration?: { seconds: number };
  artists?: Person[];
  authors?: Person[];
  author?: Person;
  album?: { id?: string; name?: string };
  thumbnail?: Thumbs;
};

type Header = {
  title?: { toString(): string };
  strapline_text_one?: { runs?: { text: string }[] };
  thumbnail?: Thumbs;
};

type PlaylistPage = {
  header?: Header;
  items: ListItem[];
  has_continuation: boolean;
  getContinuation(): Promise<PlaylistPage>;
};

type AlbumPage = { header?: Header; contents: ListItem[]; url?: string };

const ALBUM_BROWSE_PREFIX = 'MPREb_';
const ALBUM_PLAYLIST_PREFIX = 'OLAK5uy_';

function names(people: Person[] | undefined): string[] {
  return (people ?? []).map((p) => p.name?.trim() ?? '').filter((n) => n.length > 0);
}

function largest(thumbs: Thumbs | undefined): string | null {
  const list = thumbs?.contents ?? [];
  if (list.length === 0) return null;
  return list.reduce((best, t) => (t.width > best.width ? t : best)).url;
}

function toItem(node: ListItem): ReadItem {
  const channels = names(node.authors);
  if (channels.length === 0 && node.author?.name) channels.push(node.author.name);
  return {
    videoId: node.id ?? null,
    title: node.title ?? '',
    musicArtists: names(node.artists),
    channels,
    durationSeconds: node.duration ? node.duration.seconds : null,
  };
}

function listItems(nodes: ListItem[]): ListItem[] {
  return nodes.filter((node) => node.type === 'MusicResponsiveListItem');
}

function headerArtist(header: Header | undefined): string | null {
  const text = (header?.strapline_text_one?.runs ?? []).map((run) => run.text).join('').trim();
  return text.length > 0 ? text : null;
}

async function readAlbumPage(browseId: string, pacer: Pacer, signal?: AbortSignal): Promise<AlbumPage> {
  const yt = await innertube();
  return (await pacer.run(() => yt.music.getAlbum(browseId), signal)) as unknown as AlbumPage;
}

function playlistIdOfAlbumUrl(url: string | undefined): string | null {
  const id = url ? new URL(url).searchParams.get('list') : null;
  return id !== null && id.length > 0 ? id : null;
}

// Spec 161, REQ-3 REQ-5 NFR-1
export async function readYoutubePlaylist(
  reference: string,
  maxEntries: number,
  pacer: Pacer = youtubePacer,
  signal?: AbortSignal,
): Promise<PlaylistReadResult> {
  if (reference.startsWith(ALBUM_BROWSE_PREFIX)) {
    const album = await readAlbumPage(reference, pacer, signal);
    const items = listItems(album.contents ?? []);
    if (items.length === 0 || !album.header) throw new PlaylistNotFoundError(reference);
    const title = album.header.title?.toString().trim() ?? '';
    return {
      youtubePlaylistId: playlistIdOfAlbumUrl(album.url) ?? reference,
      title,
      ownerName: null,
      coverUrl: largest(album.header.thumbnail),
      albumTitle: title.length > 0 ? title : null,
      albumArtist: headerArtist(album.header),
      albumPage: true,
      items: items.map(toItem),
      hasMore: false,
    };
  }

  const yt = await innertube();
  const firstPage = (await pacer.run(() => yt.music.getPlaylist(reference), signal)) as unknown as PlaylistPage;
  let page = firstPage;
  const first = listItems(page.items);
  if (first.length === 0 && !firstPage.header) throw new PlaylistNotFoundError(reference);
  const nodes = [...first];
  while (page.has_continuation && nodes.length < maxEntries) {
    const current = page;
    page = await pacer.run(() => current.getContinuation(), signal);
    nodes.push(...listItems(page.items));
  }

  const isAlbum = reference.startsWith(ALBUM_PLAYLIST_PREFIX);
  let title = '';
  let albumTitle: string | null = null;
  let albumArtist: string | null = null;
  let coverUrl: string | null = null;
  let ownerName: string | null = null;

  if (isAlbum) {
    const withAlbum = nodes.find((node) => node.album?.name);
    albumTitle = withAlbum?.album?.name?.trim() ?? null;
    title = albumTitle ?? '';
    const names0 = nodes.length > 0 ? names(nodes[0].artists) : [];
    albumArtist = names0.length > 0 ? names0.join(', ') : null;
    coverUrl = largest(nodes.find((node) => node.thumbnail)?.thumbnail);
    const albumId = withAlbum?.album?.id;
    if (albumId?.startsWith(ALBUM_BROWSE_PREFIX)) {
      const album = await readAlbumPage(albumId, pacer, signal);
      const headerTitle = album.header?.title?.toString().trim();
      if (headerTitle) {
        albumTitle = headerTitle;
        title = headerTitle;
      }
      albumArtist = headerArtist(album.header) ?? albumArtist;
      coverUrl = largest(album.header?.thumbnail) ?? coverUrl;
    }
  } else {
    const header = firstPage.header;
    title = header?.title?.toString().trim() ?? '';
    coverUrl = largest(header?.thumbnail);
    ownerName = headerArtist(header);
  }

  return {
    youtubePlaylistId: reference,
    title,
    ownerName,
    coverUrl,
    albumTitle,
    albumArtist,
    albumPage: false,
    items: await fillMissingIds(reference, nodes.map(toItem), pacer, signal),
    hasMore: page.has_continuation,
  };
}
