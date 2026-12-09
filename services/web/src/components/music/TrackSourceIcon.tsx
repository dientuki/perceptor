import { Magnet, Upload } from "lucide-react";
import { useTranslations } from "next-intl";

type Props = {
  source: string | null;
};

// Spec 126, REQ-2; Spec 131, REQ-2; Spec 147, REQ-5
export default function TrackSourceIcon({ source }: Props) {
  const t = useTranslations("music.acquisition.source");

  if (source === "YOUTUBE") {
    return (
      <svg
        viewBox="0 0 24 24"
        role="img"
        aria-label={t("YOUTUBE")}
        className="size-5 shrink-0 text-[#FF0000]"
      >
        <title>{t("YOUTUBE")}</title>
        <path
          fill="currentColor"
          d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31.3 31.3 0 0 0 0 12a31.3 31.3 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31.3 31.3 0 0 0 24 12a31.3 31.3 0 0 0-.5-5.8Z"
        />
        <path fill="#fff" d="m9.6 15.6 6.2-3.6-6.2-3.6v7.2Z" />
      </svg>
    );
  }

  if (source === "TORRENT") {
    return (
      <span role="img" aria-label={t("TORRENT")} title={t("TORRENT")}>
        <Magnet
          size={20}
          className="shrink-0 text-gray-500 dark:text-gray-400"
          aria-hidden
        />
      </span>
    );
  }

  // Spec 147, REQ-5
  if (source === "UPLOAD") {
    return (
      <span role="img" aria-label={t("UPLOAD")} title={t("UPLOAD")}>
        <Upload
          size={20}
          className="shrink-0 text-gray-500 dark:text-gray-400"
          aria-hidden
        />
      </span>
    );
  }

  return null;
}
