"use client";

import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import AlbumReplaceWarning from "@/components/import/AlbumReplaceWarning";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";

interface ReplaceMusicSourceModalProps {
  albumTitle: string;
  busyAlbums?: string;
  // Spec 147, REQ-7
  albumReplace?: { files: number; inFlight: boolean; otherOwners: number };
  artistName?: string;
  // Spec 170, REQ-9
  trackReplace?: { trackTitle: string };
  releaseLabel: string;
  isPending: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

// Spec 131, REQ-5; Spec 132, REQ-2
export default function ReplaceMusicSourceModal({
  albumTitle,
  busyAlbums,
  albumReplace,
  artistName,
  trackReplace,
  releaseLabel,
  isPending,
  error,
  onConfirm,
  onClose,
}: ReplaceMusicSourceModalProps) {
  const t = useTranslations("music.torrent.replace");
  const tArtist = useTranslations("music.torrent.artist.replace");
  const tAlbum = useTranslations("music.replace");
  const tTrack = useTranslations("music.trackAcquire");
  const bold = (chunks: ReactNode) => (
    <span className="font-medium text-gray-800 dark:text-white">{chunks}</span>
  );

  return (
    <Modal isOpen onClose={onClose} className="max-w-[560px] m-4">
      <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
        <div className="px-2 pr-14">
          <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90 flex items-center gap-2">
            <TriangleAlert className="size-6 text-warning-500" />
            {trackReplace
              ? tTrack("replaceTitle")
              : albumReplace
                ? tAlbum("title")
                : busyAlbums === undefined
                  ? t("title")
                  : tArtist("title")}
          </h4>
        </div>
        <div className="px-2 space-y-5">
          {error && (
            <p role="alert" className={ERROR_CLASS}>
              {error}
            </p>
          )}
          {trackReplace ? (
            <div className="rounded-lg border border-warning-500/30 bg-warning-50 px-4 py-3 text-warning-700 dark:border-warning-500/30 dark:bg-warning-500/10 dark:text-warning-400">
              <p>
                {tTrack.rich("replaceMessage", {
                  track: trackReplace.trackTitle,
                  b: bold,
                })}
              </p>
            </div>
          ) : albumReplace ? (
            <AlbumReplaceWarning
              target={`${artistName} — ${albumTitle}`}
              files={albumReplace.files}
              inFlight={albumReplace.inFlight}
              otherOwners={albumReplace.otherOwners}
            />
          ) : (
            <div className="rounded-lg border border-warning-500/30 bg-warning-50 px-4 py-3 text-warning-700 dark:border-warning-500/30 dark:bg-warning-500/10 dark:text-warning-400">
              <p>
                {busyAlbums === undefined
                  ? t.rich("message", { album: albumTitle, b: bold })
                  : tArtist.rich("message", { albums: busyAlbums, b: bold })}
              </p>
            </div>
          )}
          <p className="break-all text-theme-sm text-gray-500 dark:text-gray-400">
            {releaseLabel}
          </p>
        </div>
        <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" onClick={onClose} type="button">
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            variant="danger"
            type="button"
            disabled={isPending}
            onClick={onConfirm}
          >
            {isPending ? t("replacing") : t("confirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
