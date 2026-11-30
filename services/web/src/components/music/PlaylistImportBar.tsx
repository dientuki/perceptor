"use client";

import { ListMusic } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { importMusicPlaylistAction } from "@/actions/music-playlists";
import YoutubeNoticeModal from "@/components/music/YoutubeNoticeModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";
import { hasAcceptedYoutubeNotice } from "@/lib/youtube-notice";

const INPUT_CLASS =
  "h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800";

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

// Spec 129, REQ-1 REQ-2 REQ-14 AC-1 AC-5 AC-6 AC-7 AC-18
export default function PlaylistImportBar() {
  const t = useTranslations("music.playlists.import");
  const router = useRouter();
  const notice = useModal();
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const runImport = async () => {
    const value = url.trim();
    if (!value) return;
    setIsPending(true);
    setError(null);
    try {
      const result = await importMusicPlaylistAction(value);
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        return;
      }
      router.push(`/music/playlists/${result.id}`);
    } catch (err) {
      console.error("Playlist import failed:", err);
      setError(t("errorDefault"));
    } finally {
      setIsPending(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!url.trim()) return;
    if (hasAcceptedYoutubeNotice()) {
      void runImport();
      return;
    }
    notice.openModal();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <label
        htmlFor="spotify-playlist-url"
        className="block font-medium text-gray-700 dark:text-gray-300"
      >
        {t("label")}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="spotify-playlist-url"
          type="text"
          inputMode="url"
          autoComplete="off"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder={t("placeholder")}
          className={INPUT_CLASS}
        />
        <Button
          size="sm"
          type="submit"
          disabled={isPending || !url.trim()}
          startIcon={<ListMusic size={18} />}
        >
          {isPending ? t("submitting") : t("submit")}
        </Button>
      </div>
      <p className="text-theme-sm text-gray-500 dark:text-gray-400">
        {t("hint")}
      </p>
      {error && (
        <p role="alert" className={ERROR_CLASS}>
          {error}
        </p>
      )}
      <YoutubeNoticeModal
        isOpen={notice.isOpen}
        onAccept={() => void runImport()}
        onClose={notice.closeModal}
      />
    </form>
  );
}
