import { Tags } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { musicGenreHref, musicGenreLabel } from "@/lib/music-params";

type Props = {
  name: string;
  albumCount: number;
};

// Spec 125, REQ-12
export default function GenreCard({ name, albumCount }: Props) {
  const t = useTranslations("music.library");

  return (
    <Link
      href={musicGenreHref(name)}
      className="flex min-h-11 items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition-all hover:shadow-md dark:border-gray-800 dark:bg-white/[0.03]"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400">
        <Tags size={20} />
      </span>
      <span className="min-w-0">
        <span
          className="block truncate font-semibold text-black dark:text-white"
          title={musicGenreLabel(name)}
        >
          {musicGenreLabel(name)}
        </span>
        <span className="block text-theme-sm text-gray-500 dark:text-gray-400">
          {t("albumCount", { count: albumCount })}
        </span>
      </span>
    </Link>
  );
}
