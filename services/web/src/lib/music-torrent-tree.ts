import type { MusicTorrentFile } from "@/types/downloads";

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
