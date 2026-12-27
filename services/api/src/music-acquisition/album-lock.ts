import { Prisma } from '@prisma/client';

// Spec 126, REQ-2 REQ-9; Spec 131, REQ-5
export async function lockMusicAlbum(
  tx: Prisma.TransactionClient,
  albumId: number,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM music_albums WHERE id = ${albumId} FOR UPDATE`;
}
