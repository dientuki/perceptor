"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { getLanguages } from "@/actions/languages";
import {
  getTranslationSourcesAction,
  requestSubtitleTranslationAction,
} from "@/actions/translation";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { type ErrorTranslator, translateErrorKey } from "@/lib/graphql-error";
import { languageDisplayName } from "@/lib/language-display-name";
import type { Language } from "@/types/languages";
import type {
  SubtitleTranslationSource,
  SubtitleTranslationTarget,
} from "@/types/media";

interface TranslateSubtitlesModalProps {
  isOpen: boolean;
  onClose: () => void;
  target: SubtitleTranslationTarget;
  inFlightText: string | null;
}

const REFRESH_KEYS = [
  "error.subtitleTranslation.busy",
  "error.subtitleTranslation.unavailable",
];
const BLOCKING_KEYS = [
  "error.subtitleTranslation.no_library_path",
  "error.subtitleTranslation.media_server_unavailable",
];
const SOURCE_GONE_KEY = "error.subtitleTranslation.source_not_found";
const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";
const INPUT_CLASS =
  "h-11 w-full rounded-lg border border-gray-300 bg-transparent px-3 text-base text-gray-800 shadow-theme-xs focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90";

// Spec 105, REQ-7
export default function TranslateSubtitlesModal({
  isOpen,
  onClose,
  target,
  inFlightText,
}: TranslateSubtitlesModalProps) {
  const t = useTranslations("media.translateSubtitles");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const locale = useLocale();
  const [sources, setSources] = useState<
    SubtitleTranslationSource[] | null | undefined
  >(undefined);
  const [languages, setLanguages] = useState<Language[]>([]);
  const [sourceId, setSourceId] = useState("");
  const [targetTag, setTargetTag] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isBlocked, setIsBlocked] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);

  const targetKind = "movieId" in target ? "movie" : "episode";
  const targetId = "movieId" in target ? target.movieId : target.episodeId;

  useEffect(() => {
    if (!isOpen) return;
    setSourceId("");
    setTargetTag("");
    setError(null);
    setIsBlocked(false);
    let cancelled = false;
    getLanguages()
      .then((all) => {
        if (!cancelled) setLanguages(all);
      })
      .catch(() => {
        if (!cancelled) setLanguages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    void reloadCount;
    setSources(undefined);
    setLoadFailed(false);
    let cancelled = false;
    getTranslationSourcesAction(
      targetKind === "movie" ? { movieId: targetId } : { episodeId: targetId },
    )
      .then((result) => {
        if (cancelled) return;
        if ("error" in result) {
          setError(result.error);
          setSources([]);
          setIsBlocked(true);
          return;
        }
        setSources(result.sources);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadFailed(true);
        setSources([]);
        setIsBlocked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, targetKind, targetId, reloadCount]);

  const selectable = sources?.some(
    (source) => source.id === sourceId && source.languageIso3 !== null,
  );
  const canConfirm =
    selectable === true &&
    targetTag !== "" &&
    !isPending &&
    !isBlocked &&
    inFlightText === null;

  const handleConfirm = async () => {
    setIsPending(true);
    setError(null);
    try {
      const result = await requestSubtitleTranslationAction(
        target,
        sourceId,
        targetTag,
      );
      if ("translation" in result) {
        onClose();
        router.refresh();
        return;
      }
      setError(
        translateErrorKey(
          tErrors as ErrorTranslator,
          result.errorKey,
          undefined,
          result.error,
        ),
      );
      const key = result.errorKey ?? "";
      if (REFRESH_KEYS.includes(key)) {
        router.refresh();
      } else if (key === SOURCE_GONE_KEY) {
        setSourceId("");
        setReloadCount((count) => count + 1);
      } else if (BLOCKING_KEYS.includes(key)) {
        setIsBlocked(true);
      }
    } catch {
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} className="max-w-[560px] m-4">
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
          {loadFailed && (
            <p role="alert" className={ERROR_CLASS}>
              {tErrors("network.connectionFailed")}
            </p>
          )}
          {inFlightText && (
            <p role="status" className="text-gray-600 dark:text-gray-300">
              {inFlightText}
            </p>
          )}

          <fieldset className="space-y-2">
            <legend className="mb-2 font-medium text-gray-800 dark:text-white/90">
              {t("sourceLabel")}
            </legend>
            {sources === undefined && (
              <p className="text-gray-500 dark:text-gray-400">{t("loading")}</p>
            )}
            {sources === null && (
              <p className="text-gray-500 dark:text-gray-400">{t("notRead")}</p>
            )}
            {sources?.length === 0 && !isBlocked && (
              <p className="text-gray-500 dark:text-gray-400">
                {t("noSources")}
              </p>
            )}
            {sources?.map((source) => (
              <label
                key={source.id}
                className={`flex items-start gap-3 ${
                  source.languageIso3 === null
                    ? "text-gray-400 dark:text-gray-600"
                    : "text-gray-700 dark:text-gray-300"
                }`}
              >
                <input
                  type="radio"
                  name="translation_source"
                  value={source.id}
                  checked={sourceId === source.id}
                  disabled={source.languageIso3 === null}
                  onChange={() => setSourceId(source.id)}
                  className="mt-1"
                />
                <span className="min-w-0 break-words">
                  {source.languageIso3?.toUpperCase() ?? t("unknownLanguage")}
                  {source.title && ` · ${source.title}`}
                </span>
              </label>
            ))}
          </fieldset>

          <label className="block space-y-1">
            <span className="block font-medium text-gray-800 dark:text-white/90">
              {t("targetLabel")}
            </span>
            <select
              value={targetTag}
              onChange={(e) => setTargetTag(e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="">{t("targetPlaceholder")}</option>
              {languages.map((language) => (
                <option key={language.tag} value={language.tag}>
                  {languageDisplayName(language, locale)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" type="button" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            type="button"
            disabled={!canConfirm}
            onClick={handleConfirm}
          >
            {isPending ? t("submitting") : t("confirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
