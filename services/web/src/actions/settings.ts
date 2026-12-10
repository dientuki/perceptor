"use server";

import { getTranslations } from "next-intl/server";
import {
  redirectIfUnauthenticated,
  redirectToClearSession,
} from "@/lib/auth-session";
import { fetchGraphQL } from "@/lib/graphql-client";
import { toActionError, translateGraphQLError } from "@/lib/graphql-error";
import type { Setting } from "@/types/settings";

const SETTINGS_QUERY = `
  query Settings {
    settings {
      key
      value
    }
  }
`;

const WRITE_ONLY_KEYS = new Set(["discogs_token"]);
const STORED_PLACEHOLDER = "stored";

export async function getSettings(): Promise<Setting[]> {
  const { data, errors } = await fetchGraphQL<{ settings: Setting[] }>(
    SETTINGS_QUERY,
  );

  if (errors && errors.length > 0) {
    // Called directly from SettingsPage's Server Component render — cookie
    // mutation is illegal there, so hand off to the Route Handler instead of
    // redirectIfUnauthenticated (used below, in the form action, where it's legal).
    redirectToClearSession(errors);
    throw new Error(await translateGraphQLError(errors[0]));
  }

  // Spec 140, REQ-2 NFR-6
  return (data?.settings ?? []).map((setting) =>
    WRITE_ONLY_KEYS.has(setting.key) && setting.value !== ""
      ? { key: setting.key, value: STORED_PLACEHOLDER }
      : setting,
  );
}

const DEFAULT_UI_LOCALE_QUERY = `
  query DefaultUiLocale {
    defaultUiLocale
  }
`;

// Public on the api side (`@Public()`) — read while resolving the locale for
// an anonymous request such as /login. Still goes through
// redirectToClearSession rather than swallowing errors, because it is
// awaited during a Server Component render pass (src/i18n/request.ts) where
// cookie mutation is illegal.
export async function getDefaultUiLocale(): Promise<string | null> {
  const { data, errors } = await fetchGraphQL<{
    defaultUiLocale: string | null;
  }>(DEFAULT_UI_LOCALE_QUERY);

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    throw new Error(await translateGraphQLError(errors[0]));
  }

  return data?.defaultUiLocale ?? null;
}

const DEFAULT_DATE_MONTH_FIRST_QUERY = `
  query DefaultDateMonthFirst {
    defaultDateMonthFirst
  }
`;

// Spec 096, REQ-4 AC-9
export async function getDefaultDateMonthFirst(): Promise<boolean | null> {
  try {
    const { data, errors } = await fetchGraphQL<{
      defaultDateMonthFirst: boolean | null;
    }>(DEFAULT_DATE_MONTH_FIRST_QUERY);

    if (errors && errors.length > 0) {
      return null;
    }

    return data?.defaultDateMonthFirst ?? null;
  } catch {
    return null;
  }
}

const UPDATE_SETTINGS_MUTATION = `
  mutation UpdateSettings($entries: [SettingInput!]!) {
    updateSettings(entries: $entries) {
      key
      value
    }
  }
`;

const EDITABLE_KEYS = [
  "path_downloads",
  "tracker_api_key",
  "movie_db_api_key",
  "path_movies",
  "path_shows",
  "path_shorts",
  "path_music",
  "path_devices",
  "media_server_client",
  "media_server_host",
  "media_server_port",
  "media_server_api_key",
  "ui_locale",
  "compression_resolution",
  "music_format",
  "music_library_layout",
  "music_compilations_folder",
  "music_cover_size",
  "music_cover_quality",
  "music_genres_max",
  "discogs_token",
] as const;

// Rendered through Checkbox.tsx + a hidden input carrying an explicit
// 'true'/'false' (the PathPicker hidden-input idiom — Checkbox.tsx is
// controlled and renders no `name`d input of its own). Read explicitly
// rather than through EDITABLE_KEYS's blank-value filter, and by the hidden
// input's *value*, not `formData.has(key)` — the hidden input is always
// present, so presence alone can no longer distinguish checked from
// unchecked the way a native unchecked checkbox (absent from FormData) did.
const BOOLEAN_KEYS = [
  "date_month_first",
  "movies_enabled",
  "shows_enabled",
  "shorts_enabled",
  "music_enabled",
  "music_conversion_enabled",
  "music_torrent_fallback_enabled",
  "music_phone_sync_enabled",
  "music_phone_sync_internet_enabled",
  "music_catalog_discogs_enabled",
  "music_catalog_itunes_enabled",
  "compression_enabled",
  "grain_auto_enabled",
  "dub_trim_enabled",
  "stream_end_trim_enabled",
  "subtitles_enabled",
  "subtitles_text_enabled",
  "subtitles_image_enabled",
  "schedule_refresh_movies_enabled",
  "schedule_refresh_shows_enabled",
  "schedule_refresh_episodes_enabled",
  "schedule_acquire_movies_enabled",
  "schedule_acquire_episodes_enabled",
  "schedule_import_lists_enabled",
  "schedule_refresh_artist_images_enabled",
  "schedule_refresh_artists_enabled",
  "schedule_acquire_music_enabled",
] as const;

const LIST_KEYS = [
  "subtitles_text_formats",
  "subtitles_image_formats",
] as const;

// Spec 125, REQ-3 AC-15; Spec 130, REQ-12; Spec 133, REQ-9
const CLEARABLE_KEYS = [
  "musicbrainz_contact",
  "fanart_client_key",
  "theaudiodb_api_key",
] as const;

// Spec 154, REQ-5 AC-7
const REQUIRED_KEYS = ["music_compilations_album_artist"] as const;

export async function updateSettingsAction(
  prevState: any,
  formData: FormData,
): Promise<{ error?: string; errorKey?: string } | { success: true }> {
  const entries: { key: string; value: string }[] = EDITABLE_KEYS.map(
    (key) => ({ key, value: formData.get(key) }),
  ).filter(
    (entry): entry is { key: (typeof EDITABLE_KEYS)[number]; value: string } =>
      typeof entry.value === "string" && entry.value.trim() !== "",
  );

  for (const key of BOOLEAN_KEYS) {
    entries.push({
      key,
      value: formData.get(key) === "true" ? "true" : "false",
    });
  }

  for (const key of LIST_KEYS) {
    const value = formData.get(key);
    if (typeof value === "string") {
      entries.push({ key, value });
    }
  }

  for (const key of [...CLEARABLE_KEYS, ...REQUIRED_KEYS]) {
    const value = formData.get(key);
    if (typeof value === "string") {
      entries.push({ key, value: value.trim() });
    }
  }

  const t = await getTranslations("errors");

  if (entries.length === 0) {
    return { error: t("validation.missingSettingsValues") };
  }

  let result: Awaited<ReturnType<typeof fetchGraphQL>>;
  try {
    result = await fetchGraphQL(UPDATE_SETTINGS_MUTATION, { entries });
  } catch (_err) {
    return { error: t("network.connectionFailed") };
  }

  const { errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return toActionError(errors[0]);
  }

  return { success: true };
}
