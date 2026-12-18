"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import {
  cleanMusicAlbumAction,
  musicArtistHref,
  removeMusicAlbumAction,
  removeMusicArtistAction,
} from "@/actions/music";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { useModal } from "@/hooks/useModal";

type Props = {
  kind: "artist" | "album";
  id: string;
  title: string;
  artistId?: string;
  cleanableTrackCount?: number;
  otherOwners?: number;
  className?: string;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

// Spec 125, REQ-16; Spec 146, REQ-8 REQ-11
export default function RemoveMusicButton({
  kind,
  id,
  title,
  artistId,
  cleanableTrackCount = 0,
  otherOwners = 0,
  className,
}: Props) {
  const t = useTranslations("music.remove");
  const router = useRouter();
  const { isOpen, openModal, closeModal } = useModal();
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const canDeleteFiles = kind === "album" && cleanableTrackCount > 0;

  const handleOpen = () => {
    setError(null);
    setDeleteFiles(false);
    openModal();
  };

  const handleConfirm = async () => {
    setIsPending(true);
    setError(null);
    try {
      // Spec 146, REQ-11
      if (canDeleteFiles && deleteFiles) {
        const cleaning = await cleanMusicAlbumAction(id, null, true);
        if ("error" in cleaning) {
          setError(cleaning.error);
          return;
        }
        closeModal();
        router.refresh();
        return;
      }
      const result =
        kind === "artist"
          ? await removeMusicArtistAction(id)
          : await removeMusicAlbumAction(id);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      const next =
        kind === "album" && artistId
          ? await musicArtistHref(artistId)
          : "/music";
      closeModal();
      router.push(next);
    } finally {
      setIsPending(false);
    }
  };

  const bold = (chunks: ReactNode) => (
    <span className="font-medium text-gray-800 dark:text-white">{chunks}</span>
  );

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={handleOpen}
        className={className}
      >
        <Trash2 size={18} className="text-error-500" />
        {kind === "artist" ? t("artistButton") : t("albumButton")}
      </Button>
      <div className="contents">
        <Modal
          isOpen={isOpen}
          onClose={closeModal}
          className="max-w-[500px] m-4"
        >
          <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
            <div className="px-2 pr-14">
              <h4 className="mb-6 flex items-center gap-2 text-2xl font-semibold text-gray-800 dark:text-white/90">
                <Trash2 className="size-6 text-error-500" />
                {t("title")}
              </h4>
            </div>
            <div className="px-2 space-y-5">
              {error && (
                <p role="alert" className={ERROR_CLASS}>
                  {error}
                </p>
              )}
              <p className="text-gray-600 dark:text-gray-300">
                {t.rich(kind === "artist" ? "messageArtist" : "messageAlbum", {
                  target: title,
                  b: bold,
                })}
              </p>
              {canDeleteFiles && (
                <div className="space-y-2">
                  <label className="flex items-center gap-3 text-gray-800 max-md:min-h-11 dark:text-white/90">
                    <input
                      type="checkbox"
                      checked={deleteFiles}
                      disabled={isPending}
                      onChange={(event) => setDeleteFiles(event.target.checked)}
                    />
                    {t("deleteFiles")}
                  </label>
                  {deleteFiles && (
                    <div className="space-y-1 text-warning-600 dark:text-warning-400">
                      <p>
                        {t("deleteFilesWarning", {
                          count: cleanableTrackCount,
                        })}
                      </p>
                      {otherOwners > 0 && <p>{t("deleteFilesShared")}</p>}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
              <Button
                size="sm"
                variant="outline"
                type="button"
                onClick={closeModal}
              >
                {t("cancel")}
              </Button>
              <Button
                size="sm"
                variant="danger"
                type="button"
                disabled={isPending}
                onClick={handleConfirm}
              >
                {isPending ? t("removing") : t("confirm")}
              </Button>
            </div>
          </div>
        </Modal>
      </div>
    </>
  );
}
