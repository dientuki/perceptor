"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { cleanMusicAlbumAction } from "@/actions/music";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import type { MusicTrack } from "@/types/music";

type Props = {
  albumId: string;
  albumTitle: string;
  tracks: MusicTrack[];
  otherOwners: number;
  onClose: () => void;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

// Spec 146, REQ-1 REQ-2 REQ-4 REQ-8
export default function CleanAlbumModal({
  albumId,
  albumTitle,
  tracks,
  otherOwners,
  onClose,
}: Props) {
  const t = useTranslations("music.clean");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [ticked, setTicked] = useState(
    () =>
      new Set(
        tracks.filter((track) => track.cleanable).map((track) => track.id),
      ),
  );
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const listed = tracks.filter(
    (track) => track.cleanable || track.status === "COMPLETED",
  );
  const discs = [...new Set(listed.map((track) => track.discNumber))].sort(
    (a, b) => a - b,
  );
  const cleanable = tracks.filter((track) => track.cleanable);
  const selected = cleanable.filter((track) => ticked.has(track.id));
  const all = selected.length === cleanable.length;

  const toggle = (id: string, checked: boolean) => {
    const next = new Set(ticked);
    if (checked) next.add(id);
    else next.delete(id);
    setTicked(next);
  };

  const handleConfirm = async () => {
    setIsPending(true);
    setError(null);
    try {
      const result = await cleanMusicAlbumAction(
        albumId,
        all ? null : selected.map((track) => track.id),
        false,
      );
      if ("error" in result) {
        setError(result.error);
        router.refresh();
        return;
      }
      onClose();
      router.refresh();
    } catch (err) {
      console.error("Error al limpiar el álbum:", err);
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsPending(false);
    }
  };

  const bold = (chunks: ReactNode) => (
    <span className="font-medium text-gray-800 dark:text-white">{chunks}</span>
  );

  return (
    <Modal isOpen onClose={onClose} className="max-w-[640px] m-4">
      <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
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
          <p className="text-gray-600 dark:text-gray-300">{t("body")}</p>
          <div className="max-h-[35vh] space-y-3 overflow-y-auto">
            {discs.map((disc) => (
              <div key={disc}>
                {discs.length > 1 && (
                  <p className="font-medium text-gray-800 dark:text-white/90">
                    {t("disc", { disc })}
                  </p>
                )}
                <ul className="divide-y divide-gray-200 dark:divide-gray-800">
                  {listed
                    .filter((track) => track.discNumber === disc)
                    .map((track) => (
                      <li key={track.id}>
                        <label
                          className={`flex items-center gap-3 py-2 max-md:min-h-11 ${
                            track.cleanable
                              ? "text-gray-700 dark:text-gray-300"
                              : "text-gray-400 dark:text-gray-600"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={track.cleanable && ticked.has(track.id)}
                            disabled={isPending || !track.cleanable}
                            onChange={(event) =>
                              toggle(track.id, event.target.checked)
                            }
                          />
                          <span className="w-8 shrink-0 text-theme-sm tabular-nums">
                            {track.position}
                          </span>
                          <span className="min-w-0 flex-1 break-words">
                            {track.title}
                            {!track.cleanable && (
                              <span className="block text-theme-sm">
                                {t("adopted")}
                              </span>
                            )}
                          </span>
                        </label>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="text-theme-sm text-gray-500 dark:text-gray-400">
            {t("selectedCount", { count: selected.length })}
          </p>
          {selected.length > 0 && (
            <div className="space-y-2">
              <p className="break-words text-gray-600 dark:text-gray-300">
                {t.rich(all ? "confirmAlbum" : "confirmTracks", {
                  target: all
                    ? albumTitle
                    : selected.map((track) => track.title).join(", "),
                  b: bold,
                })}
              </p>
              <p className="text-gray-600 dark:text-gray-300">
                {t("warning", { count: selected.length })}
              </p>
              {otherOwners > 0 && (
                <p className="text-warning-600 dark:text-warning-400">
                  {t("shared")}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            variant="danger"
            disabled={isPending || selected.length === 0}
            onClick={handleConfirm}
          >
            {isPending ? t("deleting") : t("confirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
