import { ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import type { MusicCatalogSource } from "@/types/music";

type Props = {
  source: MusicCatalogSource;
  sourceUrl: string | null;
  alsoIn?: MusicCatalogSource[];
};

const BADGE_CLASS =
  "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-theme-xs font-medium";
const PRIMARY_CLASS = `${BADGE_CLASS} bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400`;
const SECONDARY_CLASS = `${BADGE_CLASS} bg-gray-100 text-gray-600 dark:bg-white/5 dark:text-gray-400`;

// Spec 140, REQ-5 REQ-15
export default function CatalogSourceBadge({
  source,
  sourceUrl,
  alsoIn = [],
}: Props) {
  const t = useTranslations("music.sources");

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {sourceUrl ? (
        <a
          href={sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={`${PRIMARY_CLASS} hover:underline max-md:min-h-11`}
        >
          {t(source)}
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      ) : (
        <span className={PRIMARY_CLASS}>{t(source)}</span>
      )}
      {alsoIn.map((other) => (
        <span key={other} className={SECONDARY_CLASS}>
          {t(other)}
        </span>
      ))}
    </span>
  );
}
