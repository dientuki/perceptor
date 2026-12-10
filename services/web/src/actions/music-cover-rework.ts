"use server";

import { revalidatePath } from "next/cache";
import {
  redirectIfUnauthenticated,
  redirectToClearSession,
} from "@/lib/auth-session";
import { fetchGraphQL } from "@/lib/graphql-client";
import { toActionError } from "@/lib/graphql-error";
import type { MusicCoverRework } from "@/types/music";

const MUSIC_COVER_REWORK_FIELDS = `
  id
  status
  albumsTotal
  albumsProcessed
  albumsSkippedBusy
  reworked
  skippedAdopted
  missing
  noCover
  failed
  startedAt
  finishedAt
`;

const MUSIC_COVER_REWORK_QUERY = `
  query MusicCoverRework {
    musicCoverRework {
      ${MUSIC_COVER_REWORK_FIELDS}
    }
  }
`;

const START_MUSIC_COVER_REWORK_MUTATION = `
  mutation StartMusicCoverRework {
    startMusicCoverRework {
      ${MUSIC_COVER_REWORK_FIELDS}
    }
  }
`;

// Spec 153, REQ-10
export async function getMusicCoverRework(): Promise<MusicCoverRework | null> {
  const { data, errors } = await fetchGraphQL<{
    musicCoverRework: MusicCoverRework | null;
  }>(MUSIC_COVER_REWORK_QUERY);

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    console.error(
      errors[0]?.message || "Error al obtener el estado de las portadas",
    );
    return null;
  }

  return data?.musicCoverRework ?? null;
}

export type StartMusicCoverReworkResult =
  | { rework: MusicCoverRework }
  | { error: string; errorKey?: string };

// Spec 153, REQ-5 REQ-11
export async function startMusicCoverRework(): Promise<StartMusicCoverReworkResult> {
  const { data, errors } = await fetchGraphQL<{
    startMusicCoverRework: MusicCoverRework;
  }>(START_MUSIC_COVER_REWORK_MUTATION);

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  if (!data) {
    return { error: "Error al rehacer las portadas de la biblioteca" };
  }

  revalidatePath("/settings");
  return { rework: data.startMusicCoverRework };
}
