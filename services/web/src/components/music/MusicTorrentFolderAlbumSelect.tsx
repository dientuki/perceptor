"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import Select from "@/components/form/Select";
import { folderAlbumState } from "@/lib/music-torrent-tree";
import type { MusicTorrentAlbum, MusicTorrentFile } from "@/types/downloads";

interface MusicTorrentFolderAlbumSelectProps {
  folderKey: string;
  folderName: string;
  files: MusicTorrentFile[];
  albums: MusicTorrentAlbum[];
  disabled: boolean;
  onChange: (folderKey: string, albumId: number | null) => void;
}

const UNASSIGNED_VALUE = "none";
const MIXED_VALUE = "";

// Spec 132, REQ-5 REQ-6
export default function MusicTorrentFolderAlbumSelect({
  folderKey,
  folderName,
  files,
  albums,
  disabled,
  onChange,
}: MusicTorrentFolderAlbumSelectProps) {
  const t = useTranslations("music.torrent.files");
  const id = useId();
  const state = folderAlbumState(files, folderKey, albums);

  const value = state.scannedAlbum
    ? String(state.scannedAlbum.id)
    : state.albumId === "mixed"
      ? MIXED_VALUE
      : state.albumId === null
        ? UNASSIGNED_VALUE
        : String(state.albumId);

  const options = [
    ...(state.albumId === "mixed" && !state.scannedAlbum
      ? [{ value: MIXED_VALUE, label: t("albumPlaceholder") }]
      : []),
    ...albums
      .filter((album) => !album.scanned || album.id === state.scannedAlbum?.id)
      .map((album) => ({ value: String(album.id), label: album.title })),
    { value: UNASSIGNED_VALUE, label: t("unassigned") },
  ];

  return (
    <div className="w-64 shrink-0">
      <label htmlFor={id} className="sr-only">
        {t("albumSelect", { folder: folderName })}
      </label>
      <Select
        id={id}
        value={value}
        options={options}
        disabled={disabled || state.scannedAlbum !== null}
        onChange={(event) => {
          const next = event.target.value;
          if (next === MIXED_VALUE) return;
          onChange(folderKey, next === UNASSIGNED_VALUE ? null : Number(next));
        }}
      />
    </div>
  );
}
