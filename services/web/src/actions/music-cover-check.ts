"use server";

import { revalidatePath } from "next/cache";
import {
  redirectIfUnauthenticated,
  redirectToClearSession,
} from "@/lib/auth-session";
import { fetchGraphQL } from "@/lib/graphql-client";
import { toActionError } from "@/lib/graphql-error";
import type { MusicCoverCheck } from "@/types/music";

const MUSIC_COVER_CHECK_FIELDS = `
  id
  status
  total
  processed
  missing
  failed
  startedAt
  finishedAt
`;

const MUSIC_COVER_CHECK_QUERY = `
  query MusicCoverCheck {
    musicCoverCheck {
      ${MUSIC_COVER_CHECK_FIELDS}
    }
  }
`;

const START_MUSIC_COVER_CHECK_MUTATION = `
  mutation StartMusicCoverCheck {
    startMusicCoverCheck {
      ${MUSIC_COVER_CHECK_FIELDS}
    }
  }
`;

// Spec 182, REQ-7
export async function getMusicCoverCheck(): Promise<MusicCoverCheck | null> {
  const { data, errors } = await fetchGraphQL<{
    musicCoverCheck: MusicCoverCheck | null;
  }>(MUSIC_COVER_CHECK_QUERY);

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    console.error(
      errors[0]?.message || "Error al obtener la revisión de portadas",
    );
    return null;
  }

  return data?.musicCoverCheck ?? null;
}

export type StartMusicCoverCheckResult =
  { check: MusicCoverCheck } | { error: string; errorKey?: string };

// Spec 182, REQ-7 REQ-8
export async function startMusicCoverCheck(): Promise<StartMusicCoverCheckResult> {
  const { data, errors } = await fetchGraphQL<{
    startMusicCoverCheck: MusicCoverCheck;
  }>(START_MUSIC_COVER_CHECK_MUTATION);

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  if (!data) {
    return { error: "Error al revisar las portadas de la biblioteca" };
  }

  revalidatePath("/settings");
  return { check: data.startMusicCoverCheck };
}
