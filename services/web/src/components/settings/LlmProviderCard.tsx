"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  deleteLlmProviderAction,
  updateLlmProviderAction,
} from "@/actions/translation";
import LlmModelForm from "@/components/settings/LlmModelForm";
import LlmModelRow from "@/components/settings/LlmModelRow";
import Button from "@/components/ui/button/Button";
import type { LlmProvider } from "@/types/translation";

interface LlmProviderCardProps {
  provider: LlmProvider;
  onEdit: () => void;
  onChanged: () => void;
}

// Spec 105, REQ-2 REQ-3
export default function LlmProviderCard({
  provider,
  onEdit,
  onChanged,
}: LlmProviderCardProps) {
  const t = useTranslations("settings.translation.provider");
  const tErrors = useTranslations("errors");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const run = async (action: () => Promise<{ error: string } | object>) => {
    setIsPending(true);
    setError(null);
    try {
      const result = await action();
      if ("error" in result) {
        setError(result.error);
      }
      onChanged();
    } catch {
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <li className="space-y-4 rounded-lg border border-gray-200 p-4 dark:border-gray-800">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="font-medium text-gray-800 dark:text-white/90 break-words">
            {provider.name}
          </p>
          <p className="text-theme-sm text-gray-500 dark:text-gray-400 break-all">
            {provider.baseUrl}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-base text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={provider.enabled}
              disabled={isPending}
              onChange={(e) => {
                const enabled = e.target.checked;
                run(() =>
                  updateLlmProviderAction(provider.id, {
                    kind: provider.kind,
                    name: provider.name,
                    baseUrl: provider.baseUrl,
                    enabled,
                  }),
                );
              }}
            />
            {t("enabled")}
          </label>
          <Button size="sm" variant="outline" onClick={onEdit}>
            {t("edit")}
          </Button>
          {confirmingDelete ? (
            <>
              <Button
                size="sm"
                variant="danger"
                disabled={isPending}
                onClick={() => run(() => deleteLlmProviderAction(provider.id))}
              >
                {t("confirmDelete")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setConfirmingDelete(false)}
              >
                {t("cancel")}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="danger"
              onClick={() => setConfirmingDelete(true)}
            >
              {t("delete")}
            </Button>
          )}
        </div>
      </div>

      {confirmingDelete && (
        <p className="text-theme-sm text-gray-500 dark:text-gray-400">
          {t("deleteHint")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-base text-error-500">
          {error}
        </p>
      )}

      {provider.models.length > 0 && (
        <ul className="space-y-3">
          {provider.models.map((model) => (
            <LlmModelRow key={model.id} model={model} onChanged={onChanged} />
          ))}
        </ul>
      )}

      <LlmModelForm providerId={provider.id} onSaved={onChanged} />
    </li>
  );
}
