import { fetchGraphQL } from "@/lib/graphql-client";

export const dynamic = "force-dynamic";

const UPLOADED_COVER_QUERY = `
  query MusicAlbumUploadedCover($albumId: Int!, $size: Int!) {
    musicAlbumUploadedCover(albumId: $albumId, size: $size)
  }
`;

const COVER_SIZE = 500;

function notFound() {
  return new Response("Not Found", { status: 404 });
}

// Spec 174, REQ-8
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!/^[1-9][0-9]{0,9}$/.test(id)) return notFound();
  const albumId = Number(id);
  if (!Number.isSafeInteger(albumId) || albumId > 2147483647) return notFound();

  try {
    const { data, errors } = await fetchGraphQL<{
      musicAlbumUploadedCover: string | null;
    }>(UPLOADED_COVER_QUERY, { albumId, size: COVER_SIZE });
    const encoded = data?.musicAlbumUploadedCover;
    if (errors?.length || !encoded) return notFound();

    return new Response(new Uint8Array(Buffer.from(encoded, "base64")), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
  } catch {
    return notFound();
  }
}
