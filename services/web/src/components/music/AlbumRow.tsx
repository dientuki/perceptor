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
  genres: string[];
  coverUrl: string | null;
  href?: string | null;
  action?: ReactNode;
  catalog?: ReactNode;
  genreFiling?: GenreFiling;
};

const COVER_SIZES = "48px";

// Spec 125, REQ-13
export default function AlbumRow({
  title,
  artistName,
  year,
  genres,
  coverUrl,
  href = null,
  action,
  catalog,
  genreFiling,
}: Props) {
  const cover = <MusicCover src={coverUrl} alt={title} sizes={COVER_SIZES} />;

  return (
    <div className="group flex flex-col gap-3 py-3 md:flex-row md:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md bg-gray-100 dark:bg-gray-800">
          {href ? (
            <Link href={href} className="block h-full w-full">
              {cover}
            </Link>
          ) : (
            cover
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3
            className="font-semibold text-black dark:text-white"
            title={title}
          >
            {href ? (
              <Link href={href} className="hover:underline">
                {title}
              </Link>
            ) : (
              title
            )}
          </h3>
          {artistName !== null && (
            <p className="text-theme-sm text-gray-500 dark:text-gray-400">
              {artistName}
            </p>
          )}
          {catalog && <div className="mt-1">{catalog}</div>}
          {genres.length > 0 && (
            <div className="mt-1">
              <MusicGenreChips genres={genres} size="sm" filing={genreFiling} />
            </div>
          )}
        </div>
      </div>
      {year !== null && (
        <span className="text-theme-sm text-gray-500 md:w-14 md:text-right dark:text-gray-400">
          {year}
        </span>
      )}
      {action && <div className="md:ml-2 md:w-40">{action}</div>}
    </div>
  );
}
