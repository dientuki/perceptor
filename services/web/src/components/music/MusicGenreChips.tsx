import Link from "next/link";
import { musicGenreHref, musicGenreLabel } from "@/lib/music-params";

type Props = {
  genres: string[];
  linked?: boolean;
  size?: "md" | "sm";
};

const CHIP_BASE =
  "inline-flex items-center rounded-full bg-gray-100 font-medium text-gray-700 dark:bg-white/5 dark:text-white/80";
const CHIP_SIZE = {
  md: "px-3 py-1 text-theme-sm",
  sm: "px-2 py-0.5 text-xs",
} as const;

// Spec 125, REQ-10 REQ-13 REQ-14
export default function MusicGenreChips({
  genres,
  linked = false,
  size = "md",
}: Props) {
  if (genres.length === 0) return null;
  const chipClass = `${CHIP_BASE} ${CHIP_SIZE[size]}`;

  return (
    <ul className={`flex flex-wrap ${size === "sm" ? "gap-1" : "gap-2"}`}>
      {genres.map((genre) => (
        <li key={genre}>
          {linked ? (
            <Link
              href={musicGenreHref(genre)}
              className={`${chipClass} hover:bg-gray-200 max-md:min-h-11 dark:hover:bg-white/10`}
            >
              {musicGenreLabel(genre)}
            </Link>
          ) : (
            <span className={chipClass}>{musicGenreLabel(genre)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
