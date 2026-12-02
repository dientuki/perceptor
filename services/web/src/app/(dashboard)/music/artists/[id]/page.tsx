import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { cache } from "react";
import { getMediaCapabilities } from "@/actions/media";
import { getMusicArtist } from "@/actions/music";
import AcquireArtistButton from "@/components/music/AcquireArtistButton";
import AlbumCard from "@/components/music/AlbumCard";
import ArtistAlbumAction from "@/components/music/ArtistAlbumAction";
import ArtistHeader from "@/components/music/ArtistHeader";
import DiscographyPendingNotice from "@/components/music/DiscographyPendingNotice";
import FollowArtistButton from "@/components/music/FollowArtistButton";
import MusicGenreChips from "@/components/music/MusicGenreChips";
import RemoveMusicButton from "@/components/music/RemoveMusicButton";
import Badge from "@/components/ui/badge/Badge";
import { musicTypeLabel } from "@/lib/music-type";
import type { MusicAlbumSummary } from "@/types/music";

const getArtist = cache(getMusicArtist);

interface PageProps {
  params: Promise<{ id: string }>;
}

const GROUPS = ["album", "ep", "single", "other"] as const;
type AlbumGroup = (typeof GROUPS)[number];

const GRID_CLASS =
  "grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5";

function parseArtistId(id: string): number | null {
  const parsed = Number(id);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function groupOf(primaryType: string | null): AlbumGroup {
  switch (primaryType?.toLowerCase()) {
    case "album":
      return "album";
    case "ep":
      return "ep";
    case "single":
      return "single";
    default:
      return "other";
  }
}

function groupAlbums(
  albums: MusicAlbumSummary[],
): [AlbumGroup, MusicAlbumSummary[]][] {
  return GROUPS.map((group): [AlbumGroup, MusicAlbumSummary[]] => [
    group,
    albums
      .filter((album) => groupOf(album.primaryType) === group)
      .sort((a, b) => (b.year ?? 0) - (a.year ?? 0)),
  ]).filter(([, list]) => list.length > 0);
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { id } = await params;
  const artistId = parseArtistId(id);

  const tNotFound = await getTranslations("notFound");
  const unavailableMetadata: Metadata = {
    title: tNotFound("metadataTitle"),
    description: tNotFound("message"),
  };

  if (artistId === null) return unavailableMetadata;

  const artist = await getArtist(artistId);
  if (!artist) return unavailableMetadata;

  const t = await getTranslations("pages.music");
  return {
    title: `${artist.name} | Perceptor`,
    description: t("metadataDescription"),
  };
}

// Spec 125, REQ-2 REQ-13 REQ-15 REQ-16; Spec 126, REQ-2 REQ-15; Spec 130, REQ-7
export default async function MusicArtistPage({ params }: PageProps) {
  const { id } = await params;
  const artistId = parseArtistId(id);

  if (artistId === null) notFound();

  const [capabilities, artist] = await Promise.all([
    getMediaCapabilities(),
    getArtist(artistId),
  ]);

  if (!capabilities.musicEnabled || !artist) notFound();

  const t = await getTranslations("music");
  const meta = [artist.artistType, artist.country]
    .filter((part) => part !== null && part !== "")
    .join(" · ");
  const groups = groupAlbums(artist.albums);

  return (
    <div>
      <ArtistHeader
        name={artist.name}
        logoUrl={artist.logoUrl}
        thumbUrl={artist.thumbUrl}
      />
      <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
        <div className="space-y-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="space-y-3">
              {artist.disambiguation && (
                <p className="text-gray-600 dark:text-gray-300">
                  {artist.disambiguation}
                </p>
              )}
              {meta && (
                <p className="text-theme-sm text-gray-500 dark:text-gray-400">
                  {meta}
                </p>
              )}
              <MusicGenreChips genres={artist.genres} />
            </div>
            <div className="flex flex-col items-start gap-3 md:items-end">
              {artist.followed ? (
                <>
                  <Badge color="success">{t("artist.followed")}</Badge>
                  <AcquireArtistButton artistId={artist.id} />
                </>
              ) : (
                <FollowArtistButton mbid={artist.mbid} />
              )}
              <RemoveMusicButton
                kind="artist"
                id={artist.id}
                title={artist.name}
              />
            </div>
          </div>

          {artist.discographyPending && <DiscographyPendingNotice />}

          {groups.length === 0 ? (
            <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-gray-300 dark:border-gray-700">
              <p className="text-gray-500">{t("artist.empty")}</p>
            </div>
          ) : (
            groups.map(([group, albums]) => (
              <section key={group} className="space-y-3">
                <h2 className="text-lg font-semibold text-gray-800 dark:text-white/90">
                  {t(`artist.groups.${group}`)}
                </h2>
                <div className={GRID_CLASS}>
                  {albums.map((album) => (
                    <AlbumCard
                      key={album.id}
                      title={album.title}
                      artistName={album.artist.name}
                      year={album.year}
                      typeLabel={musicTypeLabel(
                        t,
                        album.primaryType,
                        album.secondaryTypes,
                      )}
                      coverUrl={album.coverUrl}
                      href={
                        album.inLibrary ? `/music/albums/${album.id}` : null
                      }
                      action={
                        album.inLibrary ? (
                          <div className="mt-2">
                            <Badge color="success">{t("artist.owned")}</Badge>
                          </div>
                        ) : (
                          <ArtistAlbumAction mbid={album.mbid} />
                        )
                      }
                    />
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
