import Link from "next/link";
import type { ReactNode } from "react";
import MusicCover from "@/components/music/MusicCover";
import MusicGenreChips, {
  type GenreFiling,
} from "@/components/music/MusicGenreChips";

type Props = {
  title: string;
  artistName: string | null;
  year: number | null;
  typeLabel: string | null;
  coverUrl: string | null;
  href?: string | null;
  action?: ReactNode;
  badge?: ReactNode;
  catalog?: ReactNode;
  genres?: string[];
  genreFiling?: GenreFiling;
};

const COVER_SIZES = "(max-width: 768px) 50vw, (max-width: 1024px) 33vw, 25vw";

// Spec 125, REQ-4 REQ-12 REQ-13
export default function AlbumCard({
  title,
  artistName,
  year,
  typeLabel,
  coverUrl,
  href = null,
  action,
  badge,
  catalog,
  genres = [],
  genreFiling,
}: Props) {
  const cover = <MusicCover src={coverUrl} alt={title} sizes={COVER_SIZES} />;
  const meta = [year, typeLabel].filter((part) => part !== null).join(" · ");

  return (
    <div className="group relative flex flex-col rounded-xl border border-gray-200 bg-white p-2 shadow-sm transition-all hover:shadow-md dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-gray-100 dark:bg-gray-800">
        {href ? (
          <Link href={href} className="block h-full w-full">
            {cover}
          </Link>
        ) : (
          cover
        )}
        {badge && <div className="absolute left-2 top-2">{badge}</div>}
      </div>
      {action}
      <div className="mt-3 px-1">
        <h3
          className="line-clamp-2 font-semibold text-black dark:text-white"
          title={title}
        >
          {title}
        </h3>
        {artistName !== null && (
          <p
            className="line-clamp-1 text-base text-gray-500 dark:text-gray-400"
            title={artistName}
          >
            {artistName}
          </p>
        )}
        {meta && (
          <p className="text-theme-sm text-gray-500 dark:text-gray-400">
            {meta}
          </p>
        )}
        {catalog && <div className="mt-1">{catalog}</div>}
        {genres.length > 0 && (
          <div className="mt-2">
            <MusicGenreChips genres={genres} size="sm" filing={genreFiling} />
          </div>
        )}
      </div>
    </div>
  );
}
