"use server";

import { getTranslations } from "next-intl/server";
import {
  redirectIfUnauthenticated,
  redirectToClearSession,
} from "@/lib/auth-session";
import { fetchGraphQL } from "@/lib/graphql-client";
import { toActionError, translateGraphQLError } from "@/lib/graphql-error";
import type {
  YoutubeCookiesActionResult,
  YoutubeCookiesStatus,
} from "@/types/youtube-cookies";

const YOUTUBE_COOKIES_STATUS_QUERY = `
  query YoutubeCookiesStatus {
    youtubeCookiesStatus {
      configured
      uploadedAt
    }
  }
`;

const SET_YOUTUBE_COOKIES_MUTATION = `
  mutation SetYoutubeCookies($content: String!) {
    setYoutubeCookies(content: $content) {
      configured
      uploadedAt
    }
  }
`;

const CLEAR_YOUTUBE_COOKIES_MUTATION = `
  mutation ClearYoutubeCookies {
    clearYoutubeCookies {
      configured
      uploadedAt
    }
  }
`;

// Spec 126, REQ-14
export async function getYoutubeCookiesStatus(): Promise<YoutubeCookiesStatus> {
  const { data, errors } = await fetchGraphQL<{
    youtubeCookiesStatus: YoutubeCookiesStatus;
  }>(YOUTUBE_COOKIES_STATUS_QUERY);

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    throw new Error(await translateGraphQLError(errors[0]));
  }

  return data?.youtubeCookiesStatus ?? { configured: false, uploadedAt: null };
}

async function runMutation<K extends string>(
  document: string,
  field: K,
  variables?: Record<string, unknown>,
): Promise<YoutubeCookiesActionResult> {
  let result: Awaited<
    ReturnType<typeof fetchGraphQL<Record<K, YoutubeCookiesStatus>>>
  >;

  try {
    result = await fetchGraphQL<Record<K, YoutubeCookiesStatus>>(
      document,
      variables,
    );
  } catch (_err) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  const { data, errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  if (!data?.[field]) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  return { status: data[field] };
}

// Spec 126, REQ-14
export async function setYoutubeCookiesAction(
  content: string,
): Promise<YoutubeCookiesActionResult> {
  return runMutation(SET_YOUTUBE_COOKIES_MUTATION, "setYoutubeCookies", {
    content,
  });
}

// Spec 126, REQ-14
export async function clearYoutubeCookiesAction(): Promise<YoutubeCookiesActionResult> {
  return runMutation(CLEAR_YOUTUBE_COOKIES_MUTATION, "clearYoutubeCookies");
}
