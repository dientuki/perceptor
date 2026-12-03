"use client";

import { useTranslations } from "next-intl";
import type { MusicPlaylistSyncState } from "@/types/music";

type Props = {
  state: MusicPlaylistSyncState;
};

const STATE_CLASS: Record<MusicPlaylistSyncState, string> = {
  SYNCING: "animate-pulse bg-blue-500/10 text-blue-500",
  READY: "bg-green-500/10 text-green-500",
  FAILED: "bg-red-500/10 text-red-500",
};

// Spec 129, REQ-11
export default function PlaylistSyncStateBadge({ state }: Props) {
  const t = useTranslations("music.playlists.syncState");
  const known = state in STATE_CLASS;

  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-1 text-theme-sm font-bold uppercase tracking-wider ${
        known
          ? STATE_CLASS[state]
          : "bg-gray-100 text-gray-700 dark:bg-gray-500/10 dark:text-gray-400"
      }`}
    >
      {known ? t(state) : state}
    </span>
  );
}
