"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { MediaCarousel } from "@/components/media/MediaCarousel";
import AlbumAutoAcquireCheck from "@/components/music/AlbumAutoAcquireCheck";
import AlbumCard from "@/components/music/AlbumCard";
import StatusBadge from "@/components/status/StatusBadge";
import { useDateMonthFirst } from "@/context/DateFormatContext";
import { formatReleaseDate } from "@/lib/format";
import { musicCoverUrl } from "@/lib/music-cover";
import { musicTypeLabel } from "@/lib/music-type";
import type { MusicNewRelease } from "@/types/music";

type Props = {
  items: MusicNewRelease[];
  taskEnabled: boolean;
  initialError?: string | null;
};

function localToday(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

// Spec 155, REQ-2
function isReleased(date: string, today: string): boolean {
  return date.length === today.length
    ? date <= today
    : date < today.slice(0, date.length);
}

// Spec 155, REQ-2 REQ-3
export default function NewReleasesCarousel({
  items,
  taskEnabled,
  initialError = null,
}: Props) {
  const t = useTranslations("music");
  const monthFirst = useDateMonthFirst();
  // Spec 155, REQ-2
  const [today, setToday] = useState<string | null>(null);

  useEffect(() => {
    setToday(localToday());
  }, []);

  if (initialError) {
    return (
      <section>
        <h2 className="mb-3 text-lg font-semibold text-black dark:text-white">
          {t("newReleases.heading")}
        </h2>
        <p className="rounded-lg bg-red-50 px-4 py-3 text-red-700 dark:bg-red-500/10 dark:text-red-400">
          {initialError}
        </p>
      </section>
    );
  }

  if (items.length === 0) return null;

  return (
    <MediaCarousel heading={t("newReleases.heading")}>
      {items.map((album) => {
        const date = album.firstReleaseDate;
        const meta = [
          musicTypeLabel(t, album.primaryType, album.secondaryTypes),
          date ? formatReleaseDate(date, monthFirst) : null,
        ]
          .filter((part) => part !== null)
          .join(" · ");

        return (
          <AlbumCard
            key={album.id}
            title={album.title}
            artistName={album.artist.name}
            year={null}
            typeLabel={meta || null}
            coverUrl={musicCoverUrl(album.coverUrl, 250)}
            href={
              album.inLibrary
                ? `/music/albums/${album.id}`
                : `/music/artists/${album.artist.id}`
            }
            badge={
              <div className="flex flex-col items-start gap-1">
                {date && today && (
                  <span className="rounded-full bg-gray-900/80 px-2 py-1 text-theme-xs font-semibold text-white">
                    {isReleased(date, today)
                      ? t("newReleases.released")
                      : t("newReleases.upcoming")}
                  </span>
                )}
                {album.status !== "MISSING" && (
                  <span className="rounded-full bg-white dark:bg-gray-900">
                    <StatusBadge status={album.status} />
                  </span>
                )}
              </div>
            }
            action={
              <div className="mt-2 px-1">
                <AlbumAutoAcquireCheck
                  albumId={album.id}
                  initial={album.autoAcquire}
                  taskEnabled={taskEnabled}
                />
              </div>
            }
          />
        );
      })}
    </MediaCarousel>
  );
}
