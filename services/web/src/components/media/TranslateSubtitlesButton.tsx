"use client";

import { Languages } from "lucide-react";
import { useTranslations } from "next-intl";
import TranslateSubtitlesModal from "@/components/media/TranslateSubtitlesModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";
import {
  isTranslationInFlight,
  useTranslationPoll,
} from "@/hooks/useTranslationPoll";
import { type ErrorTranslator, translateErrorKey } from "@/lib/graphql-error";
import type {
  SubtitleTranslation,
  SubtitleTranslationTarget,
} from "@/types/media";

interface TranslateSubtitlesButtonProps {
  available: boolean;
  target: SubtitleTranslationTarget;
  latest: SubtitleTranslation | null | undefined;
  compact?: boolean;
}

// Spec 105, REQ-15 REQ-16
export default function TranslateSubtitlesButton({
  available,
  target,
  latest,
  compact = false,
}: TranslateSubtitlesButtonProps) {
  const t = useTranslations("media.translateSubtitles");
  const tErrors = useTranslations("errors");
  const { isOpen, openModal, closeModal } = useModal();
  const translation = useTranslationPoll(latest);

  // Spec 105, REQ-6
  if (!available && !isOpen) return null;

  const inFlight = translation
    ? isTranslationInFlight(translation.status)
    : false;

  let statusText: string | null = null;
  if (translation) {
    if (translation.status === "FAILED") {
      statusText = translateErrorKey(
        tErrors as ErrorTranslator,
        translation.errorKey ?? undefined,
        undefined,
        t("failed"),
      );
    } else if (
      translation.status === "TRANSLATING" &&
      translation.cuesTotal !== null
    ) {
      statusText = t("progress", {
        done: translation.cuesDone,
        total: translation.cuesTotal,
      });
    } else {
      statusText = t(`status.${translation.status}`);
    }
  }

  const textClass = `text-base ${compact ? "max-w-64" : ""}`;

  return (
    <div className="w-full space-y-1">
      {available && (
        <Button
          size="sm"
          variant="outline"
          disabled={inFlight}
          onClick={openModal}
          title={inFlight && statusText ? statusText : t("button")}
          ariaLabel={t("button")}
          className="w-full"
        >
          <Languages size={compact ? 16 : 18} />
          {!compact && t("button")}
        </Button>
      )}
      {available && statusText && (
        <p
          role={translation?.status === "FAILED" ? "alert" : "status"}
          className={`${textClass} ${
            translation?.status === "FAILED"
              ? "text-error-500"
              : "text-gray-500 dark:text-gray-400"
          }`}
        >
          {statusText}
        </p>
      )}
      {available && inFlight && (
        <p className={`${textClass} text-gray-500 dark:text-gray-400`}>
          {t("takesAWhile")}
        </p>
      )}
      <TranslateSubtitlesModal
        isOpen={isOpen}
        onClose={closeModal}
        target={target}
        inFlightText={inFlight ? statusText : null}
      />
    </div>
  );
}
