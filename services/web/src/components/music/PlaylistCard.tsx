"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import MusicCover from "@/components/music/MusicCover";
import PlaylistSyncStateBadge from "@/components/music/PlaylistSyncStateBadge";
import type {
  MusicPlaylistSource,
  MusicPlaylistSyncState,
} from "@/types/music";

type Props = {
  id: string;
  name: string;
  ownerName: string | null;
  coverUrl: string | null;
  entryCount: number;
  matchedCount: number;
  completedCount: number;
  syncState: MusicPlaylistSyncState;
  source: MusicPlaylistSource;
  sourceUrl: string;
};

const COVER_SIZES = "(max-width: 768px) 50vw, (max-width: 1024px) 33vw, 25vw";

// Spec 129, REQ-11
export default function PlaylistCard({
  id,
  name,
  ownerName,
  coverUrl,
  entryCount,
  matchedCount,
  completedCount,
  syncState,
  source,
  sourceUrl,
}: Props) {
  const t = useTranslations("music.playlists.card");
  const tSource = useTranslations("music.playlists.source");
  const href = `/music/playlists/${id}`;

  return (
    <div className="group relative flex flex-col rounded-xl border border-gray-200 bg-white p-2 shadow-sm transition-all hover:shadow-md dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-gray-100 dark:bg-gray-800">
        <Link href={href} className="block h-full w-full">
          <MusicCover
            src={coverUrl}
            alt={name}
            sizes={COVER_SIZES}
            unoptimized
          />
        </Link>
      </div>
      <div className="mt-3 space-y-1 px-1">
        <h3
          className="line-clamp-2 font-semibold text-black dark:text-white"
          title={name}
        >
          <Link href={href} className="hover:text-brand-500">
            {name}
          </Link>
        </h3>
        {ownerName && (
          <p
            className="line-clamp-1 text-base text-gray-500 dark:text-gray-400"
            title={ownerName}
          >
            {t("by", { owner: ownerName })}
          </p>
        )}
        <p className="text-theme-sm text-gray-500 tabular-nums dark:text-gray-400">
          {[
            t("entries", { count: entryCount }),
            t("matched", { count: matchedCount }),
            t("completed", { count: completedCount }),
          ].join(" · ")}
        </p>
        <a
          href={sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="block text-theme-sm text-brand-500 hover:text-brand-600"
        >
          {tSource(source)}
        </a>
        <PlaylistSyncStateBadge state={syncState} />
      </div>
    </div>
  );
}
