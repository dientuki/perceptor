"use client";

import { Replace, Search } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { MusicPlaylistEntryKey } from "@/actions/music-playlists";
import DownloadErrorLine from "@/components/downloads/DownloadErrorLine";
import MusicCover from "@/components/music/MusicCover";
import PlaylistEntryCorrectionModal from "@/components/music/PlaylistEntryCorrectionModal";
import PlaylistEntryRestoreButton from "@/components/music/PlaylistEntryRestoreButton";
import StatusBadge from "@/components/status/StatusBadge";
import { useModal } from "@/hooks/useModal";
import { formatTrackDuration } from "@/lib/music-duration";
import { playlistEntrySearchHref } from "@/lib/music-playlist";
import {
  MUSIC_PLAYLIST_ERROR_KEYS,
  type MusicPlaylistEntry,
  type MusicPlaylistSource,
} from "@/types/music";

type Props = {
  playlistId: string;
  source: MusicPlaylistSource;
  entry: MusicPlaylistEntry;
};

const BUTTON_CLASS =
  "inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-theme-sm font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 max-md:min-h-11 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-white/[0.03]";

const CHIP_CLASS =
  "inline-flex items-center rounded-full bg-brand-500/10 px-2 py-0.5 text-theme-sm text-brand-500";

// Spec 129, REQ-7 REQ-8b REQ-10b REQ-11 REQ-18 AC-9 AC-10b AC-28
export default function PlaylistEntryRow({ playlistId, source, entry }: Props) {
  const t = useTranslations("music.playlists.entry");
  const correction = useModal();
  const entryKey: MusicPlaylistEntryKey | null =
    source === "YOUTUBE"
      ? entry.youtubeVideoId
        ? { youtubeVideoId: entry.youtubeVideoId }
        : null
      : { spotifyTrackId: entry.spotifyTrackId };

  const { album, track } = entry;
  const matched = entry.match === "MATCHED" && track !== null && album !== null;
  const unmatched = entry.match === "UNMATCHED";

  const albumThumb = album && (
    <div className="flex min-w-0 items-center gap-3">
      <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md bg-gray-100 dark:bg-gray-800">
        <MusicCover src={album.coverUrl} alt={album.title} sizes="48px" />
      </div>
      {entry.removedFromLibrary ? (
        <span className="line-clamp-2 text-gray-700 dark:text-gray-300">
          {album.title}
        </span>
      ) : (
        <Link
          href={`/music/albums/${album.id}`}
          className="line-clamp-2 font-medium text-brand-500 hover:text-brand-600 max-md:min-h-11"
        >
          {album.title}
        </Link>
      )}
    </div>
  );

  let matchCell: ReactNode;
  if (entry.removedFromLibrary && entryKey) {
    matchCell = (
      <div className="space-y-2">
        {albumThumb}
        <p className="text-gray-500 dark:text-gray-400">
          {t("removedFromLibrary")}
        </p>
        <PlaylistEntryRestoreButton
          playlistId={playlistId}
          position={entry.position}
          entryKey={entryKey}
        />
      </div>
    );
  } else if (matched) {
    matchCell = (
      <div className="space-y-2">
        {albumThumb}
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={track.status} />
          {entry.matchChosenByUser && (
            <span className={CHIP_CLASS}>{t("chosenByHand")}</span>
          )}
        </div>
        {entry.lastError && (
          <DownloadErrorLine error={entry.lastError} hideStage />
        )}
      </div>
    );
  } else if (unmatched) {
    matchCell = (
      <div className="space-y-1">
        {entry.lastError && (
          <DownloadErrorLine error={entry.lastError} hideStage />
        )}
        {entry.lastError?.key === MUSIC_PLAYLIST_ERROR_KEYS.noMatch && (
          <Link
            href={playlistEntrySearchHref(entry.artistLine, entry.title)}
            className="inline-flex items-center gap-1 text-brand-500 hover:text-brand-600 max-md:min-h-11"
          >
            <Search size={16} />
            {t("searchByHand")}
          </Link>
        )}
      </div>
    );
  } else {
    matchCell = (
      <div className="space-y-1">
        <span className="text-gray-500 dark:text-gray-400">{t("pending")}</span>
        {entry.lastError && (
          <DownloadErrorLine error={entry.lastError} hideStage />
        )}
      </div>
    );
  }

  return (
    <li className="grid gap-3 py-4 md:grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,20rem)_auto] md:items-center">
      <span className="text-gray-500 tabular-nums dark:text-gray-400">
        {entry.position}
      </span>
      <div className="min-w-0">
        <p className="font-medium text-gray-800 dark:text-white/90">
          {entry.title}
        </p>
        <p className="text-gray-500 dark:text-gray-400">
          {entry.artistLine}
          <span className="ml-2 text-theme-sm tabular-nums">
            {formatTrackDuration(entry.durationMs)}
          </span>
        </p>
      </div>
      <div className="min-w-0">{matchCell}</div>
      <div>
        {entryKey && (
          <button
            type="button"
            onClick={correction.openModal}
            className={BUTTON_CLASS}
          >
            <Replace size={16} />
            {matched ? t("notThisOne") : t("pick")}
          </button>
        )}
        {entryKey && correction.isOpen && (
          <PlaylistEntryCorrectionModal
            playlistId={playlistId}
            position={entry.position}
            entryKey={entryKey}
            title={entry.title}
            artistLine={entry.artistLine}
            onClose={correction.closeModal}
          />
        )}
      </div>
    </li>
  );
}
