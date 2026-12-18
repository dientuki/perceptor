import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { cache } from "react";
import { getMediaCapabilities } from "@/actions/media";
import { getMusicArtist } from "@/actions/music";
import { getMusicDeviceChoices } from "@/actions/music-devices";
import AcquireArtistButton from "@/components/music/AcquireArtistButton";
import AlbumCard from "@/components/music/AlbumCard";
import AlbumRow from "@/components/music/AlbumRow";
import ArtistAlbumAction from "@/components/music/ArtistAlbumAction";
import ArtistAlbumGroup from "@/components/music/ArtistAlbumGroup";
import ArtistAlbumView from "@/components/music/ArtistAlbumView";
import ArtistHeader from "@/components/music/ArtistHeader";
import CatalogSourceBadge from "@/components/music/CatalogSourceBadge";
import DiscographyPendingNotice from "@/components/music/DiscographyPendingNotice";
import FollowArtistButton from "@/components/music/FollowArtistButton";
import MusicGenreChips from "@/components/music/MusicGenreChips";
import RefreshDiscographyButton from "@/components/music/RefreshDiscographyButton";
import RemoveMusicButton from "@/components/music/RemoveMusicButton";
import SearchArtistTorrentButton from "@/components/music/SearchArtistTorrentButton";
import SendToPhoneButton from "@/components/music/SendToPhoneButton";
import StatusBadge from "@/components/status/StatusBadge";
import {
  compareNewestFirst,
  groupAlbums,
  isDownloadedAlbum,
} from "@/lib/music-artist-groups";
import {
  MUSIC_ARTIST_VIEW_COOKIE,
  parseArtistView,
} from "@/lib/music-artist-view";
import { referenceOf } from "@/lib/music-catalog";
import { musicTypeLabel } from "@/lib/music-type";

const getArtist = cache(getMusicArtist);

interface PageProps {
  params: Promise<{ id: string }>;
}

function parseArtistId(id: string): number | null {
  const parsed = Number(id);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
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

// Spec 125, REQ-2 REQ-13 REQ-15 REQ-16; Spec 126, REQ-2 REQ-15; Spec 130, REQ-7; Spec 132, REQ-1; Spec 154, REQ-13 REQ-14; Spec 156, REQ-5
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
  const view = parseArtistView(
    (await cookies()).get(MUSIC_ARTIST_VIEW_COOKIE)?.value,
  );
  const meta = [artist.artistType, artist.country]
    .filter((part) => part !== null && part !== "")
    .join(" · ");
  const groups = groupAlbums(artist.albums);
  const genreFiling = {
    max: capabilities.musicGenresMax,
    overflowLabel: t("artist.genreNotFiled"),
  };
  const appearances = [...artist.appearsOn].sort((a, b) =>
    compareNewestFirst(a.album, b.album),
  );
  const removable =
    artist.followed || artist.albums.some((album) => album.inLibrary);
  // Spec 156, REQ-1 REQ-5 REQ-12
  const phones =
    capabilities.phoneSyncAvailable && removable
      ? await getMusicDeviceChoices()
      : null;
  // Spec 140, REQ-9
  const ownLink = artist.catalogLinks.find(
    (link) => link.source === artist.source,
  );

  // Spec 154, REQ-14
  const emptyHeader =
    !artist.followed &&
    !removable &&
    !artist.disambiguation &&
    !meta &&
    artist.genres.length === 0 &&
    artist.catalogLinks.length === 0 &&
    !artist.discographyPending;

  return (
    <div>
      <ArtistHeader
        empty={emptyHeader}
        name={artist.name}
        catalogName={artist.nameEdited ? artist.catalogName : null}
        logoUrl={artist.logoUrl}
        thumbUrl={artist.thumbUrl}
        actions={
          <>
            <FollowArtistButton
              reference={ownLink ? referenceOf(ownLink) : null}
              followed={artist.followed}
            />
            {artist.followed && <AcquireArtistButton artistId={artist.id} />}
            {artist.followed && (
              <RefreshDiscographyButton artistId={artist.id} />
            )}
            {artist.followed && (
              <SearchArtistTorrentButton
                artistId={artist.id}
                artistName={artist.catalogName}
              />
            )}
            {phones && (
              <SendToPhoneButton
                kind="ARTIST"
                targetId={artist.id}
                deviceIds={artist.deviceIds}
                devices={phones}
              />
            )}
            {removable && (
              <RemoveMusicButton
                kind="artist"
                id={artist.id}
                title={artist.name}
              />
            )}
          </>
        }
        footer={artist.discographyPending ? <DiscographyPendingNotice /> : null}
      >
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
          {artist.catalogLinks.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-theme-sm text-gray-500 dark:text-gray-400">
              <span>{t("artist.catalogs")}:</span>
              {artist.catalogLinks.map((link) => (
                <span
                  key={link.source}
                  className="inline-flex items-center gap-1.5"
                >
                  <CatalogSourceBadge
                    source={link.source}
                    sourceUrl={link.sourceUrl}
                  />
                  {t(`artist.linkedBy.${link.linkedBy}`)}
                </span>
              ))}
            </div>
          )}
        </div>
      </ArtistHeader>
      <div className="mt-6 space-y-4">
        {groups.length === 0 && appearances.length === 0 ? (
          <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-gray-300 dark:border-gray-700">
            <p className="text-gray-500">{t("artist.empty")}</p>
          </div>
        ) : (
          <ArtistAlbumView initialView={view}>
            {groups.map(([group, albums], index) => (
              <ArtistAlbumGroup
                key={group}
                defaultOpen={index === 0}
                title={t(`artist.groups.${group}`)}
                downloadedCount={albums.filter(isDownloadedAlbum).length}
                total={albums.length}
                items={albums.map((album) => {
                  const href = album.inLibrary
                    ? `/music/albums/${album.id}`
                    : null;
                  const badge = album.inLibrary ? (
                    <StatusBadge key={album.id} status={album.status} />
                  ) : null;
                  const addAction = (
                    <ArtistAlbumAction
                      key={album.id}
                      source={album.source}
                      sourceId={album.sourceId}
                    />
                  );
                  return {
                    key: album.id,
                    downloaded: isDownloadedAlbum(album),
                    card: (
                      <AlbumCard
                        title={album.title}
                        artistName={null}
                        genres={album.genres}
                        genreFiling={genreFiling}
                        year={album.year}
                        typeLabel={musicTypeLabel(
                          t,
                          album.primaryType,
                          album.secondaryTypes,
                        )}
                        coverUrl={album.coverUrl}
                        href={href}
                        action={
                          badge ? (
                            <div className="mt-2">{badge}</div>
                          ) : (
                            addAction
                          )
                        }
                      />
                    ),
                    row: (
                      <AlbumRow
                        title={album.title}
                        artistName={null}
                        genres={album.genres}
                        genreFiling={genreFiling}
                        year={album.year}
                        coverUrl={album.coverUrl}
                        href={href}
                        action={badge ?? addAction}
                      />
                    ),
                  };
                })}
              />
            ))}
            {appearances.length > 0 && (
              <ArtistAlbumGroup
                defaultOpen={groups.length === 0}
                title={t("artist.appearsOn")}
                downloadedCount={
                  appearances.filter(({ album }) => isDownloadedAlbum(album))
                    .length
                }
                total={appearances.length}
                items={appearances.map(({ album, tracks }) => {
                  const catalog = (
                    <ul
                      key={album.id}
                      className="text-theme-sm text-gray-700 dark:text-gray-300"
                    >
                      {tracks.map((track) => (
                        <li key={track.id} className="break-words">
                          {track.title}
                        </li>
                      ))}
                    </ul>
                  );
                  return {
                    key: album.id,
                    downloaded: isDownloadedAlbum(album),
                    card: (
                      <AlbumCard
                        title={album.title}
                        artistName={
                          album.compilationArtistName ?? album.artist.name
                        }
                        genres={album.genres}
                        genreFiling={genreFiling}
                        year={album.year}
                        typeLabel={musicTypeLabel(
                          t,
                          album.primaryType,
                          album.secondaryTypes,
                        )}
                        coverUrl={album.coverUrl}
                        href={`/music/albums/${album.id}`}
                        action={
                          <div className="mt-2">
                            <StatusBadge status={album.status} />
                          </div>
                        }
                        catalog={catalog}
                      />
                    ),
                    row: (
                      <AlbumRow
                        title={album.title}
                        artistName={
                          album.compilationArtistName ?? album.artist.name
                        }
                        genres={album.genres}
                        genreFiling={genreFiling}
                        year={album.year}
                        coverUrl={album.coverUrl}
                        href={`/music/albums/${album.id}`}
                        action={<StatusBadge status={album.status} />}
                        catalog={catalog}
                      />
                    ),
                  };
                })}
              />
            )}
          </ArtistAlbumView>
        )}
      </div>
    </div>
  );
}
