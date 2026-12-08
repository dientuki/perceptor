"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import Button from "@/components/ui/button/Button";

type Props = {
  ownedHref: string | null;
  adding: boolean;
  error?: string | null;
  canAdd?: boolean;
  onAdd: () => void;
};

// Spec 125, REQ-6 REQ-7
export default function MusicResultAction({
  ownedHref,
  adding,
  error = null,
  canAdd = true,
  onAdd,
}: Props) {
  const t = useTranslations("music.action");

  if (ownedHref) {
    return (
      <Link
        href={ownedHref}
        className="mt-2 inline-flex items-center justify-center gap-2 rounded-lg bg-brand-500 px-4 py-3 font-medium text-white shadow-theme-xs transition hover:bg-brand-600 max-md:min-h-11"
      >
        {t("go")}
      </Link>
    );
  }

  return (
    <div className="mt-2 flex flex-col gap-2">
      {canAdd && (
        <Button
          size="sm"
          onClick={onAdd}
          startIcon={<Plus />}
          disabled={adding}
        >
          {adding ? t("adding") : t("add")}
        </Button>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-theme-sm text-red-700 dark:bg-red-500/10 dark:text-red-400"
        >
          {error}
        </p>
      )}
    </div>
  );
}
