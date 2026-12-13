import Link from "next/link";
import { musicGenreHref, musicGenreLabel } from "@/lib/music-params";

type Props = {
  genres: string[];
  linked?: boolean;
  size?: "md" | "sm";
  filing?: GenreFiling;
};

export type GenreFiling = { max: number; overflowLabel: string };

const CHIP_BASE =
  "inline-flex items-center rounded-full bg-gray-100 font-medium text-gray-700 dark:bg-white/5 dark:text-white/80";
const CHIP_FILED =
  "border border-green-300 !bg-green-50 !text-green-800 dark:border-green-500/40 dark:!bg-green-500/10 dark:!text-green-300";
const CHIP_OVERFLOW =
  "border border-amber-300 !bg-amber-50 !text-amber-800 dark:border-amber-500/40 dark:!bg-amber-500/10 dark:!text-amber-300";
const CHIP_SIZE = {
  md: "px-3 py-1 text-theme-sm",
  sm: "px-2 py-0.5 text-xs",
} as const;

// Spec 125, REQ-10 REQ-13 REQ-14
export default function MusicGenreChips({
  genres,
  linked = false,
  size = "md",
  filing,
}: Props) {
  if (genres.length === 0) return null;
  const baseClass = `${CHIP_BASE} ${CHIP_SIZE[size]}`;

  return (
    <ul className={`flex flex-wrap ${size === "sm" ? "gap-1" : "gap-2"}`}>
      {genres.map((genre, index) => {
        const overflow = filing !== undefined && index >= filing.max;
        const chipClass = `${baseClass} ${
          filing === undefined ? "" : overflow ? CHIP_OVERFLOW : CHIP_FILED
        }`;
        return (
        <li key={genre} title={overflow ? filing?.overflowLabel : undefined}>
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
        );
      })}
    </ul>
  );
}
