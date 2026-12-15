"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { reenrichMusicAlbumAction } from "@/actions/music";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";

type Props = {
  albumId: string;
  mbid: string | null;
  onClose: () => void;
  onDone: () => void;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

const IN_PROGRESS_KEY = "error.music.enrichment_in_progress";

// Spec 167, REQ-1
export default function ReenrichAlbumModal({
  albumId,
  mbid,
  onClose,
  onDone,
}: Props) {
  const t = useTranslations("music.album.reenrichDialog");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [link, setLink] = useState(
    mbid ? `https://musicbrainz.org/release-group/${mbid}` : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (isPending) return;
    setIsPending(true);
    setError(null);
    try {
      const result = await reenrichMusicAlbumAction(albumId, link);
      if ("error" in result) {
        setError(result.error);
        if (result.errorKey === IN_PROGRESS_KEY) router.refresh();
        return;
      }
      onDone();
      onClose();
      router.refresh();
    } catch (err) {
      console.error("Album re-enrichment failed:", err);
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} className="max-w-[640px] m-4">
      <form
        onSubmit={(event) => void submit(event)}
        className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11"
      >
        <div className="px-2 pr-14">
          <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90">
            {t("title")}
          </h4>
        </div>
        <div className="px-2 space-y-5">
          {error && (
            <p role="alert" className={ERROR_CLASS}>
              {error}
            </p>
          )}
          <div className="space-y-2">
            <label
              htmlFor="reenrich-album-link"
              className="font-medium text-gray-800 dark:text-white/90"
            >
              {t("label")}
            </label>
            <input
              id="reenrich-album-link"
              type="text"
              value={link}
              autoComplete="off"
              placeholder={t("placeholder")}
              disabled={isPending}
              onChange={(event) => setLink(event.target.value)}
              className="h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800"
            />
            <p className="text-theme-sm text-gray-500 dark:text-gray-400">
              {t("hint")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button size="sm" type="submit" disabled={isPending}>
            {isPending ? t("searching") : t("confirm")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
