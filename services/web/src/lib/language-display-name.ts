import type { Language } from "@/types/languages";

// Spec 105, REQ-7 REQ-19
export function languageDisplayName(
  language: Language,
  locale: string,
): string {
  try {
    return (
      new Intl.DisplayNames([locale], { type: "language" }).of(language.tag) ??
      language.name
    );
  } catch {
    return language.name;
  }
}
