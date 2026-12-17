"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { redirectIfUnauthenticated } from "@/lib/auth-session";
import { fetchGraphQL } from "@/lib/graphql-client";
import { toActionError } from "@/lib/graphql-error";
import type { MusicActionError } from "@/types/music";

export type MusicAlbumCoverResult = { success: true } | MusicActionError;

// Spec 174, REQ-8 REQ-10
const SET_MUSIC_ALBUM_COVER_MUTATION = `
  mutation SetMusicAlbumCover($albumId: Int!, $cover: MusicAlbumCoverInput) {
    setMusicAlbumCover(albumId: $albumId, cover: $cover) {
      id
    }
  }
`;

async function connectionFailed(): Promise<MusicActionError> {
  const t = await getTranslations("errors");
  return { error: t("network.connectionFailed") };
}

// Spec 174, REQ-8 REQ-10
export async function setMusicAlbumCover(
  albumId: string,
  contentBase64: string | null,
): Promise<MusicAlbumCoverResult> {
  let result: Awaited<
    ReturnType<typeof fetchGraphQL<{ setMusicAlbumCover: { id: number } }>>
  >;
  try {
    result = await fetchGraphQL<{ setMusicAlbumCover: { id: number } }>(
      SET_MUSIC_ALBUM_COVER_MUTATION,
      {
        albumId: Number(albumId),
        cover: contentBase64 === null ? null : { contentBase64 },
      },
    );
  } catch (_err) {
    return connectionFailed();
  }

  const { data, errors } = result;
  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return toActionError(errors[0]);
  }
  if (!data?.setMusicAlbumCover) return connectionFailed();

  revalidatePath("/music", "layout");
  return { success: true };
}
