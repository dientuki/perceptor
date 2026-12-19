import { PrismaService } from '@/prisma/prisma.service';

// Spec 142, REQ-3 REQ-16
export async function rememberArtistCountry(
  prisma: Pick<PrismaService, 'musicArtist'>,
  artistId: number,
  country: string | null | undefined,
): Promise<boolean> {
  if (!country) return false;
  const { count } = await prisma.musicArtist.updateMany({
    where: { id: artistId, country: null },
    data: { country },
  });
  return count > 0;
}
