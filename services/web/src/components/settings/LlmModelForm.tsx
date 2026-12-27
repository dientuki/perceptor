"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import {
  createLlmModelAction,
  updateLlmModelAction,
} from "@/actions/translation";
import Label from "@/components/form/Label";
import Button from "@/components/ui/button/Button";
import type { LlmModel } from "@/types/translation";

interface LlmModelFormProps {
  providerId: number;
  // Set when editing; absent when adding.
  editing?: LlmModel;
  onSaved: () => void;
  onCancel?: () => void;
}

const INPUT_CLASS =
  "h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800";

// Spec 105, REQ-2
export default function LlmModelForm({
  providerId,
  editing,
  onSaved,
  onCancel,
}: LlmModelFormProps) {
  const t = useTranslations("settings.translation.model");
  const tErrors = useTranslations("errors");
  const id = useId();
  const [model, setModel] = useState(editing?.model ?? "");
  const [label, setLabel] = useState(editing?.label ?? "");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsPending(true);
    setError(null);

    const input = { model, label: label.trim() === "" ? null : label.trim() };

    try {
      const result = editing
        ? await updateLlmModelAction(editing.id, input)
        : await createLlmModelAction(providerId, input);

      if ("error" in result) {
        setError(result.error);
        return;
      }

      if (!editing) {
        setModel("");
        setLabel("");
      }
      onSaved();
      onCancel?.();
    } catch {
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr_auto]">
        <div>
          <Label htmlFor={`${id}-model`}>{t("modelLabel")}</Label>
          <input
            id={`${id}-model`}
            type="text"
            autoComplete="off"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className={INPUT_CLASS}
          />
        </div>
        <div>
          <Label htmlFor={`${id}-label`}>{t("labelLabel")}</Label>
          <input
            id={`${id}-label`}
            type="text"
            autoComplete="off"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className={INPUT_CLASS}
          />
        </div>
        <div className="flex gap-2">
          <Button size="sm" type="submit" disabled={isPending}>
            {editing ? t("save") : t("add")}
          </Button>
          {onCancel && (
            <Button size="sm" variant="outline" onClick={onCancel}>
              {t("cancel")}
            </Button>
          )}
        </div>
      </div>
      <p className="text-theme-sm text-gray-500 dark:text-gray-400">
        {t("help")}
      </p>
      {error && (
        <p role="alert" className="text-base text-error-500">
          {error}
        </p>
      )}
    </form>
  );
}
