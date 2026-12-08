import Link from "next/link";
import type { ReactNode } from "react";
import MusicCover from "@/components/music/MusicCover";
import { artistCardCandidates } from "@/lib/artist-image";

const AVATAR_SIZES = "(max-width: 768px) 50vw, (max-width: 1024px) 33vw, 25vw";

type Props = {
  name: string;
  disambiguation: string | null;
  artistType: string | null;
  country: string | null;
  href?: string | null;
  action?: ReactNode;
  thumbUrl?: string | null;
  logoUrl?: string | null;
  catalog?: ReactNode;
};

// Spec 125, REQ-4 REQ-12; Spec 130, REQ-6
export default function ArtistCard({
  name,
  disambiguation,
  artistType,
  country,
  href = null,
  action,
  thumbUrl = null,
  logoUrl = null,
  catalog,
}: Props) {
  const meta = [artistType, country]
    .filter((part) => part !== null && part !== "")
    .join(" · ");
  const avatar = (
    <MusicCover
      sources={artistCardCandidates({ thumbUrl, logoUrl })}
      alt={name}
      sizes={AVATAR_SIZES}
      placeholder="artist"
    />
  );

  return (
    <div className="group relative flex flex-col rounded-xl border border-gray-200 bg-white p-2 shadow-sm transition-all hover:shadow-md dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-gray-100 dark:bg-gray-800">
        {href ? (
          <Link href={href} className="block h-full w-full">
            {avatar}
          </Link>
        ) : (
          avatar
        )}
      </div>
      {action}
      <div className="mt-3 px-1">
        <h3
          className="line-clamp-2 font-semibold text-black dark:text-white"
          title={name}
        >
          {name}
        </h3>
        {disambiguation && (
          <p
            className="line-clamp-2 text-base text-gray-500 dark:text-gray-400"
            title={disambiguation}
          >
            {disambiguation}
          </p>
        )}
        {meta && (
          <p className="text-theme-sm text-gray-500 dark:text-gray-400">
            {meta}
          </p>
        )}
        {catalog && <div className="mt-1">{catalog}</div>}
      </div>
    </div>
  );
}
