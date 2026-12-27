"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getSubtitleTranslationAction } from "@/actions/translation";
import type {
  SubtitleTranslation,
  SubtitleTranslationStatus,
} from "@/types/media";

// Spec 105, REQ-16
export const TRANSLATION_POLL_MS = 4000;

export function isTranslationInFlight(
  status: SubtitleTranslationStatus,
): boolean {
  return status !== "COMPLETED" && status !== "FAILED";
}

// Spec 105, REQ-16
export function useTranslationPoll(
  latest: SubtitleTranslation | null | undefined,
): SubtitleTranslation | null {
  const router = useRouter();
  const [polled, setPolled] = useState<SubtitleTranslation | null>(null);
  const [goneId, setGoneId] = useState<number | null>(null);

  const usePolled =
    latest != null &&
    polled?.id === latest.id &&
    isTranslationInFlight(latest.status);
  const current = usePolled ? polled : (latest ?? null);

  const pollId =
    current && isTranslationInFlight(current.status) && current.id !== goneId
      ? current.id
      : null;

  useEffect(() => {
    if (pollId === null) return;

    let cancelled = false;
    let pending = false;
    const timer = setInterval(async () => {
      if (pending) return;
      pending = true;
      try {
        const next = await getSubtitleTranslationAction(pollId);
        if (cancelled) return;
        if (next) setPolled(next);
        else setGoneId(pollId);
        if (!next || !isTranslationInFlight(next.status)) {
          clearInterval(timer);
          router.refresh();
        }
      } catch {
        // Spec 105, REQ-16
      } finally {
        pending = false;
      }
    }, TRANSLATION_POLL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pollId, router]);

  return current;
}
