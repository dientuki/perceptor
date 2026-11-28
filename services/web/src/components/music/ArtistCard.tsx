import { MicVocal } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

type Props = {
  name: string;
  disambiguation: string | null;
  artistType: string | null;
  country: string | null;
  href?: string | null;
  action?: ReactNode;
};

// Spec 125, REQ-4 REQ-12
export default function ArtistCard({
  name,
  disambiguation,
  artistType,
  country,
  href = null,
  action,
}: Props) {
  const meta = [artistType, country]
    .filter((part) => part !== null && part !== "")
    .join(" · ");
  const avatar = (
    <span
      role="img"
      aria-label={name}
      className="flex h-full w-full items-center justify-center text-gray-400 dark:text-gray-500"
    >
      <MicVocal className="h-1/3 w-1/3" strokeWidth={1.5} />
    </span>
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
      </div>
    </div>
  );
}
