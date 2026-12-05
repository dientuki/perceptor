"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import Checkbox from "@/components/form/input/Checkbox";
import LanguagePickerField from "@/components/preferences/LanguagePickerField";
import Button from "@/components/ui/button/Button";
import type { Language } from "@/types/languages";

type LanguageAction = (
  prevState: unknown,
  formData: FormData,
) => Promise<{ error?: string } | { success: true }>;

type AudioMandatoryAction = (
  mandatory: boolean,
) => Promise<{ error: string } | { success: true }>;

function tagsFrom(languages: Language[]): string[] {
  return languages.map((language) => language.tag);
}

interface TitleLanguagesFormProps {
  options: Language[];
  audioSelected: Language[];
  subtitleSelected: Language[];
  audioMandatory: boolean;
  allowMissingOriginalAudio: boolean;
  setAudioAction: LanguageAction;
  setSubtitleAction: LanguageAction;
  setAudioMandatoryAction: AudioMandatoryAction;
  setAllowMissingOriginalAudioAction: AudioMandatoryAction;
  onSaved?: () => void;
}

// Spec 039, REQ-1 REQ-8
export default function TitleLanguagesForm({
  options,
  audioSelected,
  subtitleSelected,
  audioMandatory,
  allowMissingOriginalAudio,
  setAudioAction,
  setSubtitleAction,
  setAudioMandatoryAction,
  setAllowMissingOriginalAudioAction,
  onSaved,
}: TitleLanguagesFormProps) {
  const t = useTranslations("media.languagePicker");
  const [isPending, startTransition] = useTransition();
  const [errors, setErrors] = useState<string[]>([]);

  const [audioTags, setAudioTags] = useState<string[]>(() =>
    tagsFrom(audioSelected),
  );
  const [subtitleTags, setSubtitleTags] = useState<string[]>(() =>
    tagsFrom(subtitleSelected),
  );
  const [mandatory, setMandatory] = useState(audioMandatory);
  const [allowMissingOriginal, setAllowMissingOriginal] = useState(
    allowMissingOriginalAudio,
  );

  const handleSubmit = () => {
    setErrors([]);

    startTransition(async () => {
      const audioForm = new FormData();
      audioForm.set("tags", audioTags.join(","));
      const subtitleForm = new FormData();
      subtitleForm.set("tags", subtitleTags.join(","));

      const [
        audioResult,
        subtitleResult,
        audioMandatoryResult,
        allowMissingOriginalResult,
      ] = await Promise.all([
        setAudioAction(null, audioForm),
        setSubtitleAction(null, subtitleForm),
        setAudioMandatoryAction(mandatory),
        setAllowMissingOriginalAudioAction(allowMissingOriginal),
      ]);

      const newErrors: string[] = [];
      if (audioResult && "error" in audioResult && audioResult.error) {
        newErrors.push(audioResult.error);
        setAudioTags(tagsFrom(audioSelected));
      }
      if (subtitleResult && "error" in subtitleResult && subtitleResult.error) {
        newErrors.push(subtitleResult.error);
        setSubtitleTags(tagsFrom(subtitleSelected));
      }
      if (
        audioMandatoryResult &&
        "error" in audioMandatoryResult &&
        audioMandatoryResult.error
      ) {
        newErrors.push(audioMandatoryResult.error);
        setMandatory(audioMandatory);
      }
      if ("error" in allowMissingOriginalResult) {
        newErrors.push(allowMissingOriginalResult.error);
        setAllowMissingOriginal(allowMissingOriginalAudio);
      }

      setErrors(newErrors);
      if (newErrors.length === 0) {
        onSaved?.();
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <LanguagePickerField
            options={options}
            value={audioTags}
            onChange={setAudioTags}
            label={t("audioLabel")}
          />
          <Checkbox
            id="title-audio-mandatory"
            checked={mandatory}
            onChange={setMandatory}
            label={t("audioMandatoryLabel")}
          />
          {/* Spec 137, REQ-5 */}
          <Checkbox
            id="title-allow-missing-original-audio"
            checked={allowMissingOriginal}
            onChange={setAllowMissingOriginal}
            label={t("allowMissingOriginalAudioLabel")}
          />
          <p className="text-gray-500 dark:text-gray-400">
            {t("allowMissingOriginalAudioHelp")}
          </p>
        </div>
        <div className="space-y-4">
          <LanguagePickerField
            options={options}
            value={subtitleTags}
            onChange={setSubtitleTags}
            label={t("subtitleLabel")}
          />
        </div>
      </div>

      {errors.length > 0 && (
        <div className="space-y-1 rounded-lg bg-error-50 p-3 dark:bg-error-500/10">
          {errors.map((message) => (
            <p key={message} className="text-error-500">
              {message}
            </p>
          ))}
        </div>
      )}

      <div>
        <Button size="sm" disabled={isPending} onClick={handleSubmit}>
          {isPending ? t("saving") : t("save")}
        </Button>
      </div>
    </div>
  );
}
