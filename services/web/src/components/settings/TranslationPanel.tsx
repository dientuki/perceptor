"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import Label from "@/components/form/Label";
import LlmProviderCard from "@/components/settings/LlmProviderCard";
import LlmProviderForm from "@/components/settings/LlmProviderForm";
import TranslationRulesForm from "@/components/settings/TranslationRulesForm";
import Button from "@/components/ui/button/Button";
import type { LlmProvider, TranslationRules } from "@/types/translation";

interface TranslationPanelProps {
  providers: LlmProvider[];
  rules: TranslationRules;
}

const MODEL_TYPES = ["internet", "localPc", "localContainer"] as const;

const SELECT_CLASS =
  "h-11 w-full cursor-not-allowed rounded-lg border border-gray-300 bg-transparent px-3 text-base text-gray-500 shadow-theme-xs dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400";

// Spec 105, REQ-18
export default function TranslationPanel({
  providers,
  rules,
}: TranslationPanelProps) {
  const t = useTranslations("settings.translation");
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<LlmProvider | null>(null);

  const refresh = () => router.refresh();

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
          {t("title")}
        </h3>
        <p className="mt-1 text-theme-sm text-gray-500 dark:text-gray-400">
          {t("description")}
        </p>
      </div>

      <div>
        <Label htmlFor="translation_model_type">{t("typeLabel")}</Label>
        <select
          id="translation_model_type"
          value="localPc"
          disabled
          onChange={() => {}}
          className={SELECT_CLASS}
        >
          {MODEL_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`type.${type}`)}
            </option>
          ))}
        </select>
        <p className="mt-1.5 text-theme-sm text-gray-500 dark:text-gray-400">
          {t("typeHelp")}
        </p>
      </div>

      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h4 className="text-base font-medium text-gray-800 dark:text-white/90">
            {t("providersTitle")}
          </h4>
          <Button
            size="sm"
            startIcon={<Plus size={16} />}
            onClick={() => setAdding(true)}
          >
            {t("addProvider")}
          </Button>
        </div>

        {providers.length === 0 ? (
          <p className="text-base text-gray-500 dark:text-gray-400">
            {t("noProviders")}
          </p>
        ) : (
          <ul className="space-y-3">
            {providers.map((provider) => (
              <LlmProviderCard
                key={provider.id}
                provider={provider}
                onEdit={() => setEditing(provider)}
                onChanged={refresh}
              />
            ))}
          </ul>
        )}
      </div>

      <TranslationRulesForm initial={rules} />

      <LlmProviderForm
        isOpen={adding || editing !== null}
        onClose={() => {
          setAdding(false);
          setEditing(null);
        }}
        editing={editing}
        onSaved={refresh}
      />
    </div>
  );
}
