"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { saveTranslationRulesAction } from "@/actions/translation";
import Label from "@/components/form/Label";
import Button from "@/components/ui/button/Button";
import type { TranslationRules } from "@/types/translation";

interface TranslationRulesFormProps {
  initial: TranslationRules;
}

const FIELDS = [
  { name: "vocabulary", base: "baseVocabulary" },
  { name: "grammar", base: "baseGrammar" },
] as const;

const TEXTAREA_CLASS =
  "w-full rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800";

// Spec 105, REQ-20
export default function TranslationRulesForm({
  initial,
}: TranslationRulesFormProps) {
  const t = useTranslations("settings.translation.rules");
  const tErrors = useTranslations("errors");
  const [values, setValues] = useState({
    vocabulary: initial.vocabulary,
    grammar: initial.grammar,
  });
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [isPending, setIsPending] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsPending(true);
    setError(null);
    setSaved(false);

    try {
      const result = await saveTranslationRulesAction(values);

      if ("error" in result) {
        setError(result.error);
        return;
      }

      setValues({
        vocabulary: result.rules.vocabulary,
        grammar: result.rules.grammar,
      });
      setSaved(true);
    } catch {
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <h4 className="text-base font-medium text-gray-800 dark:text-white/90">
          {t("title")}
        </h4>
        <p className="mt-1 text-theme-sm text-gray-500 dark:text-gray-400">
          {t("description")}
        </p>
      </div>

      {FIELDS.map(({ name, base }) => (
        <div key={name}>
          <Label htmlFor={`translation_rules_${name}`}>{t(name)}</Label>
          <textarea
            id={`translation_rules_${name}`}
            rows={5}
            spellCheck={false}
            placeholder={t(`${name}Placeholder`)}
            value={values[name]}
            disabled={isPending}
            onChange={(e) => {
              setValues({ ...values, [name]: e.target.value });
              setSaved(false);
            }}
            className={TEXTAREA_CLASS}
          />
          <details className="mt-1.5 text-theme-sm text-gray-500 dark:text-gray-400">
            <summary className="cursor-pointer">{t("base")}</summary>
            <p lang="en" className="mt-2 whitespace-pre-line">
              {initial[base]}
            </p>
          </details>
        </div>
      ))}

      {error && (
        <p
          role="alert"
          className="text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg"
        >
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button size="sm" type="submit" disabled={isPending}>
          {isPending ? t("saving") : t("save")}
        </Button>
        {saved && (
          <p
            role="status"
            className="text-theme-sm text-gray-500 dark:text-gray-400"
          >
            {t("saved")}
          </p>
        )}
      </div>
    </form>
  );
}
