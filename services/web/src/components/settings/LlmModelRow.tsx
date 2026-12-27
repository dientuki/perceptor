"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  deleteLlmModelAction,
  useLlmModelAction as markModelInUseAction,
  testLlmModelAction,
} from "@/actions/translation";
import LlmModelForm from "@/components/settings/LlmModelForm";
import Button from "@/components/ui/button/Button";
import { type ErrorTranslator, translateErrorKey } from "@/lib/graphql-error";
import type { LlmModel, LlmModelTestResult } from "@/types/translation";

interface LlmModelRowProps {
  model: LlmModel;
  onChanged: () => void;
}

// Spec 105, REQ-2 REQ-4
export default function LlmModelRow({ model, onChanged }: LlmModelRowProps) {
  const t = useTranslations("settings.translation.model");
  const tErrors = useTranslations("errors");
  const [isEditing, setIsEditing] = useState(false);
  const [test, setTest] = useState<LlmModelTestResult | null>(null);
  const [testedModel, setTestedModel] = useState<string | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const handleTest = async () => {
    setIsTesting(true);
    setError(null);
    setTest(null);
    setTestedModel(model.model);
    try {
      const outcome = await testLlmModelAction(model.id);
      if ("error" in outcome) {
        setError(outcome.error);
        return;
      }
      setTest(outcome.result);
    } catch {
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsTesting(false);
    }
  };

  if (isEditing) {
    return (
      <li className="rounded-lg bg-gray-50 p-3 dark:bg-white/[0.02]">
        <LlmModelForm
          providerId={model.providerId}
          editing={model}
          onSaved={onChanged}
          onCancel={() => setIsEditing(false)}
        />
      </li>
    );
  }

  const shownTest = testedModel === model.model ? test : null;

  return (
    <li className="space-y-2 rounded-lg bg-gray-50 p-3 dark:bg-white/[0.02]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          {model.label && (
            <p className="font-medium text-gray-800 dark:text-white/90 break-words">
              {model.label}
            </p>
          )}
          <p className="text-theme-sm text-gray-500 dark:text-gray-400 break-all">
            {model.model}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-base text-gray-700 dark:text-gray-300">
            <input
              type="radio"
              name="llm_model_in_use"
              checked={model.inUse}
              disabled={isPending}
              onChange={() => run(() => markModelInUseAction(model.id))}
            />
            {t("use")}
          </label>
          <Button
            size="sm"
            variant="outline"
            disabled={isTesting}
            onClick={handleTest}
          >
            {isTesting ? t("testing") : t("test")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setIsEditing(true)}
          >
            {t("edit")}
          </Button>
          <Button
            size="sm"
            variant="danger"
            disabled={isPending}
            onClick={() => run(() => deleteLlmModelAction(model.id))}
          >
            {t("delete")}
          </Button>
        </div>
      </div>
      {isTesting && (
        <p role="status" className="text-base text-gray-500 dark:text-gray-400">
          {t("testingHint")}
        </p>
      )}
      {shownTest?.ok && (
        <p role="status" className="text-base text-success-500">
          {t("testOk", { seconds: (shownTest.elapsedMs / 1000).toFixed(1) })}
        </p>
      )}
      {shownTest && !shownTest.ok && (
        <p role="alert" className="text-base text-error-500">
          {translateErrorKey(
            tErrors as ErrorTranslator,
            shownTest.errorKey ?? undefined,
            undefined,
            t("testFailed"),
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="text-base text-error-500">
          {error}
        </p>
      )}
    </li>
  );
}
