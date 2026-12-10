"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  getMusicAlbumEditionsAction,
  setMusicAlbumEditionAction,
} from "@/actions/music";
import AlbumReplaceWarning from "@/components/import/AlbumReplaceWarning";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { useDateMonthFirst } from "@/context/DateFormatContext";
import { formatDate } from "@/lib/format";
import type { MusicEdition } from "@/types/music";

type Props = {
  albumId: string;
  libraryFileCount: number;
  acquisitionInFlight: boolean;
  otherOwners: number;
  onClose: () => void;
};

const NOTICE_CLASS =
  "text-base text-warning-600 bg-warning-50 dark:bg-warning-500/10 p-3 rounded-lg";

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

function formatPartialDate(date: string, monthFirst: boolean): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return formatDate(date, monthFirst);
  const yearMonth = /^(\d{4})-(\d{2})$/.exec(date);
  if (yearMonth) return `${yearMonth[2]}/${yearMonth[1]}`;
  return date;
}

// Spec 125, REQ-8 AC-8 AC-9; Spec 126, REQ-9 AC-12; Spec 142, REQ-13; Spec 148, REQ-10; Spec 151, REQ-2
export default function EditionModal({
  albumId,
  libraryFileCount,
  acquisitionInFlight,
  otherOwners,
  onClose,
}: Props) {
  const t = useTranslations("music.edition");
  const tSource = useTranslations("music.edition.source");
  const tErrors = useTranslations("errors");
  const tReplace = useTranslations("music.replace");
  const router = useRouter();
  const monthFirst = useDateMonthFirst();
  const [editions, setEditions] = useState<MusicEdition[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [replaceRequired, setReplaceRequired] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMusicAlbumEditionsAction(albumId)
      .then((result) => {
        if (cancelled) return;
        if ("error" in result) {
          setError(result.error);
          setEditions([]);
          return;
        }
        setEditions(result.editions);
        setSelected(
          result.editions.find((edition) => edition.selected)?.sourceId ?? null,
        );
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Error al obtener las ediciones:", err);
        setLoadFailed(true);
        setEditions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [albumId]);

  const shownError =
    error ?? (loadFailed ? tErrors("network.connectionFailed") : null);
  const current =
    editions?.find((edition) => edition.selected)?.sourceId ?? null;

  const chosen = editions?.find((item) => item.sourceId === selected);
  const needsWarning =
    chosen !== undefined &&
    chosen.sourceId !== current &&
    (libraryFileCount > 0 || acquisitionInFlight || replaceRequired);

  const sourceLabel = (edition: MusicEdition) =>
    tSource.has(edition.source) ? tSource(edition.source) : edition.source;

  const switchEdition = async ({ force }: { force: boolean }) => {
    const edition = editions?.find((item) => item.sourceId === selected);
    if (!edition) return;
    setIsPending(true);
    setError(null);
    setLoadFailed(false);
    try {
      const result = await setMusicAlbumEditionAction(
        albumId,
        { source: edition.source, sourceId: edition.sourceId },
        force,
      );
      if ("error" in result) {
        setError(result.error);
        if (result.errorKey === "error.music.album_replace_required") {
          setReplaceRequired(true);
          router.refresh();
        }
        if (result.errorKey === "error.music.edition_not_in_album") {
          // Spec 142, REQ-13
          const reloaded = await getMusicAlbumEditionsAction(albumId);
          if ("editions" in reloaded) {
            setEditions(reloaded.editions);
            setSelected(
              reloaded.editions.find((item) => item.selected)?.sourceId ?? null,
            );
          }
        }
        return;
      }
      onClose();
      router.refresh();
    } catch (err) {
      console.error("Error al cambiar la edición:", err);
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsPending(false);
    }
  };

  const handleConfirm = () => switchEdition({ force: false });

  const handleReplaceConfirm = () => switchEdition({ force: true });

  return (
    <Modal isOpen onClose={onClose} className="max-w-[640px] m-4">
      <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
        <div className="px-2 pr-14">
          <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90">
            {t("title")}
          </h4>
        </div>
        <div className="px-2 space-y-5">
          {shownError && (
            <p role="alert" className={ERROR_CLASS}>
              {shownError}
            </p>
          )}
          <p className="text-gray-600 dark:text-gray-300">{t("body")}</p>
          <p className="text-gray-600 dark:text-gray-300">{t("download")}</p>
          {otherOwners > 0 && (
            <p role="status" className={NOTICE_CLASS}>
              {t("shared", { count: otherOwners })}
            </p>
          )}
          {editions === null ? (
            <p className="text-gray-500 dark:text-gray-400">{t("loading")}</p>
          ) : editions.length === 0 ? (
            !shownError && (
              <p className="text-gray-500 dark:text-gray-400">{t("empty")}</p>
            )
          ) : (
            <fieldset className="max-h-[50vh] space-y-2 overflow-y-auto">
              <legend className="sr-only">{t("title")}</legend>
              {editions.map((edition) => {
                const meta = [
                  sourceLabel(edition),
                  edition.date
                    ? formatPartialDate(edition.date, monthFirst)
                    : null,
                  edition.country,
                  edition.format,
                  edition.storefront?.toUpperCase() ?? null,
                  t("trackCount", { count: edition.trackCount }),
                ]
                  .filter((part) => part !== null && part !== "")
                  .join(" · ");
                return (
                  <label
                    key={edition.sourceId}
                    className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-gray-200 px-4 py-3 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50 dark:border-gray-800 dark:has-[:checked]:bg-brand-500/10"
                  >
                    <input
                      type="radio"
                      name="music-edition"
                      value={edition.sourceId}
                      checked={selected === edition.sourceId}
                      onChange={() => {
                        setSelected(edition.sourceId);
                        setError(null);
                        setReplaceRequired(false);
                      }}
                      className="mt-1 size-4 accent-brand-500"
                    />
                    <span className="min-w-0">
                      <span className="block font-medium text-gray-800 dark:text-white/90">
                        {edition.title}
                        {edition.selected && (
                          <span className="ml-2 rounded-full bg-success-50 px-2 py-0.5 text-theme-sm text-success-600 dark:bg-success-500/15 dark:text-success-500">
                            {t("current")}
                          </span>
                        )}
                      </span>
                      {edition.disambiguation && (
                        <span className="block text-theme-sm text-gray-500 dark:text-gray-400">
                          {edition.disambiguation}
                        </span>
                      )}
                      <span className="block text-theme-sm text-gray-500 dark:text-gray-400">
                        {meta}
                      </span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {needsWarning && (
            <AlbumReplaceWarning
              variant="switch"
              target={[
                sourceLabel(chosen),
                chosen.title,
                chosen.date ? formatPartialDate(chosen.date, monthFirst) : null,
              ]
                .filter((part) => part !== null && part !== "")
                .join(" · ")}
              files={libraryFileCount}
              inFlight={acquisitionInFlight}
              otherOwners={otherOwners}
            />
          )}
        </div>
        <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" type="button" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            variant={needsWarning ? "danger" : "primary"}
            type="button"
            disabled={isPending || !selected || selected === current}
            onClick={needsWarning ? handleReplaceConfirm : handleConfirm}
          >
            {isPending
              ? t("saving")
              : needsWarning
                ? tReplace("confirm")
                : t("confirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
