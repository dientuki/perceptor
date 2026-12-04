import Link from "next/link";
import { musicGenreHref, musicGenreLabel } from "@/lib/music-params";

type Props = {
  genres: string[];
  linked?: boolean;
};

const CHIP_CLASS =
  "inline-flex items-center rounded-full bg-gray-100 px-3 py-1 text-theme-sm font-medium text-gray-700 dark:bg-white/5 dark:text-white/80";

// Spec 125, REQ-10 REQ-13 REQ-14
export default function MusicGenreChips({ genres, linked = false }: Props) {
  if (genres.length === 0) return null;

  return (
    <ul className="flex flex-wrap gap-2">
      {genres.map((genre) => (
        <li key={genre}>
          {linked ? (
            <Link
              href={musicGenreHref(genre)}
              className={`${CHIP_CLASS} hover:bg-gray-200 max-md:min-h-11 dark:hover:bg-white/10`}
            >
              {musicGenreLabel(genre)}
            </Link>
          ) : (
            <span className={CHIP_CLASS}>{musicGenreLabel(genre)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
