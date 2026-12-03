import type {
  MusicTorrentAlbum,
  MusicTorrentFile,
  MusicTorrentFolderAlbum,
} from "@/types/downloads";

export interface MusicTorrentFolderNode {
  kind: "folder";
  name: string;
  key: string;
  children: MusicTorrentTreeNode[];
  paths: string[];
}

export interface MusicTorrentFileNode {
  kind: "file";
  name: string;
  key: string;
  file: MusicTorrentFile;
}

export interface MusicTorrentAlbumNode {
  kind: "album";
  albumTitle: string | null;
  key: string;
  children: MusicTorrentTreeNode[];
  paths: string[];
}

export type MusicTorrentTreeNode =
  | MusicTorrentAlbumNode
  | MusicTorrentFolderNode
  | MusicTorrentFileNode;

// Spec 132, REQ-5 REQ-6
export function buildMusicTorrentTree(
  files: MusicTorrentFile[],
): MusicTorrentTreeNode[] {
  const groups = new Map<number | null, MusicTorrentFile[]>();
  for (const file of files) {
    const group = groups.get(file.albumId);
    if (group) group.push(file);
    else groups.set(file.albumId, [file]);
  }

  if (groups.size <= 1) return buildFolderTree(files);

  const albums: MusicTorrentAlbumNode[] = [...groups.entries()].map(
    ([albumId, groupFiles]) => ({
      kind: "album",
      albumTitle: albumId === null ? null : (groupFiles[0].albumTitle ?? ""),
      key: albumId === null ? "album:none" : `album:${albumId}`,
      children: buildFolderTree(groupFiles),
      paths: groupFiles.map((file) => file.path),
    }),
  );

  return albums.sort((a, b) => {
    if (a.albumTitle === null) return b.albumTitle === null ? 0 : 1;
    if (b.albumTitle === null) return -1;
    return (
      a.albumTitle.localeCompare(b.albumTitle, undefined, {
        sensitivity: "base",
      }) || a.key.localeCompare(b.key)
    );
  });
}

// Spec 132, REQ-5 REQ-6
export function applyFolderChoices(
  files: MusicTorrentFile[],
  choices: MusicTorrentFolderAlbum[],
  albums: MusicTorrentAlbum[],
): MusicTorrentFile[] {
  if (choices.length === 0) return files;
  const titles = new Map(albums.map((album) => [album.id, album.title]));
  return files.map((file) => {
    let chosen: MusicTorrentFolderAlbum | null = null;
    for (const choice of choices) {
      if (!file.path.startsWith(`${choice.folder}/`)) continue;
      if (chosen === null || choice.folder.length > chosen.folder.length) {
        chosen = choice;
      }
    }
    if (chosen === null) return file;
    return {
      ...file,
      albumId: chosen.albumId,
      albumTitle:
        chosen.albumId === null ? null : (titles.get(chosen.albumId) ?? null),
    };
  });
}

// Spec 132, REQ-5 REQ-6
export function audioFolders(files: MusicTorrentFile[]): Set<string> {
  const counts = new Map<string, number>();
  const withAudio = new Set<string>();
  for (const file of files) {
    const segments = file.path.split("/").filter((segment) => segment !== "");
    let key = "";
    for (const segment of segments.slice(0, -1)) {
      key = `${key}${segment}/`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (file.audio) withAudio.add(key);
    }
  }
  const folders = new Set<string>();
  for (const key of withAudio) {
    if (counts.get(key) !== files.length) folders.add(key);
  }
  return folders;
}

export interface MusicTorrentFolderAlbumState {
  albumId: number | null | "mixed";
  scannedAlbum: MusicTorrentAlbum | null;
}

// Spec 132, REQ-5 REQ-6
export function folderAlbumState(
  files: MusicTorrentFile[],
  folderKey: string,
  albums: MusicTorrentAlbum[],
): MusicTorrentFolderAlbumState {
  const audio = files.filter(
    (file) => file.audio && file.path.startsWith(folderKey),
  );
  const ids = new Set(audio.map((file) => file.albumId));
  const scannedAlbum =
    albums.find((album) => album.scanned && ids.has(album.id)) ?? null;
  const albumId =
    ids.size === 1 ? [...ids][0] : ids.size === 0 ? null : "mixed";
  return { albumId, scannedAlbum };
}

// Spec 132, REQ-5 REQ-6
export function folderFilesToTick(
  files: MusicTorrentFile[],
  folderKey: string,
): string[] {
  return files
    .filter(
      (file) =>
        file.path.startsWith(folderKey) &&
        (file.audio || file.path.toLowerCase().endsWith(".cue")),
    )
    .map((file) => file.path);
}

// Spec 131, REQ-6
function buildFolderTree(files: MusicTorrentFile[]): MusicTorrentTreeNode[] {
  const root: MusicTorrentFolderNode = {
    kind: "folder",
    name: "",
    key: "",
    children: [],
    paths: [],
  };

  for (const file of files) {
    const segments = file.path.split("/").filter((segment) => segment !== "");
    let folder = root;
    folder.paths.push(file.path);
    for (const [index, segment] of segments.entries()) {
      if (index === segments.length - 1) {
        folder.children.push({
          kind: "file",
          name: segment,
          key: file.path,
          file,
        });
        break;
      }
      const key = `${folder.key}${segment}/`;
      let next = folder.children.find(
        (child): child is MusicTorrentFolderNode =>
          child.kind === "folder" && child.key === key,
      );
      if (!next) {
        next = { kind: "folder", name: segment, key, children: [], paths: [] };
        folder.children.push(next);
      }
      next.paths.push(file.path);
      folder = next;
    }
  }

  return root.children;
}
