"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { addMusicAlbumAction, addMusicArtistAction } from "@/actions/music";
import AlbumCard from "@/components/music/AlbumCard";
import ArtistCard from "@/components/music/ArtistCard";
import MusicResultAction from "@/components/music/MusicResultAction";
import { musicTypeLabel } from "@/lib/music-type";
import type { MusicAddResult, MusicSearchResults } from "@/types/music";

type Props = {
  results: MusicSearchResults | null;
  error: string | null;
  showArtists?: boolean;
  showAlbums?: boolean;
};

const GRID_CLASS =
  "grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4";

const HEADING_CLASS = "text-lg font-semibold text-gray-800 dark:text-white/90";

const EMPTY_CLASS =
  "flex h-24 items-center justify-center rounded-xl border border-dashed border-gray-300 text-gray-500 dark:border-gray-700";

// Spec 125, REQ-5
export default function MusicSearchSections({
  results,
  error,
  showArtists = true,
  showAlbums = true,
}: Props) {
  const t = useTranslations("music");
  const [adding, setAdding] = useState<string | null>(null);
  const [addedArtists, setAddedArtists] = useState<Record<string, string>>({});
  const [addedAlbums, setAddedAlbums] = useState<Record<string, string>>({});
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});

  const add = async (
    mbid: string,
    action: (mbid: string) => Promise<MusicAddResult>,
    record: (id: string) => void,
  ) => {
    setAdding(mbid);
    setCardErrors(({ [mbid]: _cleared, ...rest }) => rest);
    try {
      const result = await action(mbid);
      if ("error" in result) {
        setCardErrors((prev) => ({ ...prev, [mbid]: result.error }));
      } else {
        record(result.id);
      }
    } catch (err) {
      console.error("Error al agregar música:", err);
      setCardErrors((prev) => ({ ...prev, [mbid]: t("search.errorAdd") }));
    } finally {
      setAdding(null);
    }
  };

  if (!showArtists && !showAlbums) return null;

  if (error) {
    return (
      <section className="space-y-3">
        <h2 className={HEADING_CLASS}>{t("search.title")}</h2>
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-4 py-3 text-red-700 dark:bg-red-500/10 dark:text-red-400"
        >
          {error}
        </p>
      </section>
    );
  }

  if (!results) return null;

  return (
    <div className="space-y-6">
      <section className="space-y-3" hidden={!showArtists}>
        <h2 className={HEADING_CLASS}>{t("search.artists")}</h2>
        {results.artists.length === 0 ? (
          <p className={EMPTY_CLASS}>{t("search.emptyArtists")}</p>
        ) : (
          <div className={GRID_CLASS}>
            {results.artists.map((artist) => {
              const ownedId =
                addedArtists[artist.mbid] ??
                (artist.inLibrary && artist.artistId !== null
                  ? String(artist.artistId)
                  : null);
              return (
                <ArtistCard
                  key={artist.mbid}
                  name={artist.name}
                  disambiguation={artist.disambiguation}
                  artistType={artist.artistType}
                  country={artist.country}
                  thumbUrl={artist.thumbUrl}
                  logoUrl={artist.logoUrl}
                  href={ownedId ? `/music/artists/${ownedId}` : null}
                  action={
                    <MusicResultAction
                      ownedHref={ownedId ? `/music/artists/${ownedId}` : null}
                      adding={adding === artist.mbid}
                      error={cardErrors[artist.mbid]}
                      onAdd={() =>
                        add(artist.mbid, addMusicArtistAction, (id) =>
                          setAddedArtists((prev) => ({
                            ...prev,
                            [artist.mbid]: id,
                          })),
                        )
                      }
                    />
                  }
                />
              );
            })}
          </div>
        )}
      </section>
      <section className="space-y-3" hidden={!showAlbums}>
        <h2 className={HEADING_CLASS}>{t("search.albums")}</h2>
        {results.albums.length === 0 ? (
          <p className={EMPTY_CLASS}>{t("search.emptyAlbums")}</p>
        ) : (
          <div className={GRID_CLASS}>
            {results.albums.map((album) => {
              const ownedId =
                addedAlbums[album.mbid] ??
                (album.inLibrary && album.albumId !== null
                  ? String(album.albumId)
                  : null);
              return (
                <AlbumCard
                  key={album.mbid}
                  title={album.title}
                  artistName={album.artistName}
                  year={album.year}
                  typeLabel={musicTypeLabel(
                    t,
                    album.primaryType,
                    album.secondaryTypes,
                  )}
                  coverUrl={album.coverUrl}
                  href={ownedId ? `/music/albums/${ownedId}` : null}
                  action={
                    <MusicResultAction
                      ownedHref={ownedId ? `/music/albums/${ownedId}` : null}
                      adding={adding === album.mbid}
                      error={cardErrors[album.mbid]}
                      onAdd={() =>
                        add(album.mbid, addMusicAlbumAction, (id) =>
                          setAddedAlbums((prev) => ({
                            ...prev,
                            [album.mbid]: id,
                          })),
                        )
                      }
                    />
                  }
                />
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
