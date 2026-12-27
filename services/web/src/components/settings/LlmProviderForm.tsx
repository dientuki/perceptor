"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  createLlmProviderAction,
  updateLlmProviderAction,
} from "@/actions/translation";
import Label from "@/components/form/Label";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import type { LlmProvider, LlmProviderInput } from "@/types/translation";

interface LlmProviderFormProps {
  isOpen: boolean;
  onClose: () => void;
  // Set when editing; null when adding.
  editing: LlmProvider | null;
  onSaved: () => void;
}

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";
const INPUT_CLASS =
  "h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800";
const BASE_URL_PLACEHOLDER = "http://192.168.1.10:11434";

// Spec 105, REQ-1 NFR-5
export default function LlmProviderForm({
  isOpen,
  onClose,
  editing,
  onSaved,
}: LlmProviderFormProps) {
  const t = useTranslations("settings.translation.form");
  const tErrors = useTranslations("errors");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setName(editing?.name ?? "");
      setBaseUrl(editing?.baseUrl ?? "");
      setEnabled(editing?.enabled ?? true);
      setError(null);
    }
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsPending(true);
    setError(null);

    const input: LlmProviderInput = {
      kind: "OLLAMA",
      name,
      baseUrl,
      enabled,
    };

    try {
      const result = editing
        ? await updateLlmProviderAction(editing.id, input)
        : await createLlmProviderAction(input);

      if ("error" in result) {
        setError(result.error);
        return;
      }

      onSaved();
      onClose();
    } catch {
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} className="max-w-[560px] m-4">
      <form
        onSubmit={handleSubmit}
        className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11"
      >
        <div className="px-2 pr-14">
          <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90">
            {editing ? t("editTitle") : t("addTitle")}
          </h4>
        </div>
        <div className="px-2 space-y-5">
          {error && (
            <p role="alert" className={ERROR_CLASS}>
              {error}
            </p>
          )}
          <div>
            <Label htmlFor="llm_provider_name">{t("nameLabel")}</Label>
            <input
              id="llm_provider_name"
              type="text"
              autoComplete="off"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <Label htmlFor="llm_provider_base_url">{t("baseUrlLabel")}</Label>
            <input
              id="llm_provider_base_url"
              type="text"
              autoComplete="off"
              placeholder={BASE_URL_PLACEHOLDER}
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              className={INPUT_CLASS}
            />
            <p className="mt-1.5 text-theme-sm text-gray-500 dark:text-gray-400">
              {t("baseUrlHelp")}
            </p>
          </div>
          <label className="flex items-center gap-2 text-base text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            {t("enabledLabel")}
          </label>
        </div>
        <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button size="sm" type="submit" disabled={isPending}>
            {isPending ? t("saving") : t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
