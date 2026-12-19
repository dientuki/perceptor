import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getMusicLibraryPage } from "@/actions/music";
import AlbumCard from "@/components/music/AlbumCard";
import ArtistCard from "@/components/music/ArtistCard";
import GenreCard from "@/components/music/GenreCard";
import MusicLibraryPager from "@/components/music/MusicLibraryPager";
import MusicLibraryToolbar from "@/components/music/MusicLibraryToolbar";
import StatusBadge from "@/components/status/StatusBadge";
import type { RawSearchParams } from "@/lib/library-params";
import {
  MUSIC_DISPLAY_COOKIE,
  musicHref,
  normalizeMusicParams,
  parseMusicDisplayCookie,
} from "@/lib/music-params";
import { musicTypeLabel } from "@/lib/music-type";

type Props = {
  searchParams: RawSearchParams;
  phoneSyncAvailable: boolean;
};

const GRID_CLASS =
  "grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4";

const BADGED_STATUSES = new Set([
  "QUEUED",
  "DOWNLOADING",
  "PAUSED",
  "ENCODING",
  "ERROR",
]);

// Spec 125, REQ-12
function albumBadge(status: string, incompleteLabel: string) {
  if (status === "COMPLETED") return null;
  if (BADGED_STATUSES.has(status)) return <StatusBadge status={status} />;
  return (
    <span className="inline-flex items-center rounded-full bg-amber-500/10 px-2 py-1 text-theme-sm font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
      {incompleteLabel}
    </span>
  );
}

// Spec 125, REQ-12
export default async function MusicLibrary({
  searchParams,
  phoneSyncAvailable,
}: Props) {
  const t = await getTranslations("music");
  const cookie = (await cookies()).get(MUSIC_DISPLAY_COOKIE)?.value;
  const defaults = parseMusicDisplayCookie(cookie);
  const { state, invalid } = normalizeMusicParams(searchParams, cookie);

  if (invalid) redirect(musicHref(state, {}, defaults));

  const result = await getMusicLibraryPage(
    state.view,
    state.sort,
    state.genre,
    state.page,
    state.pageSize,
    state.search,
  );

  if (result === null) notFound();

  if (result.totalCount > 0 && result.page !== state.page) {
    redirect(musicHref(state, { page: result.page }, defaults));
  }

  const emptyMessage =
    state.search !== null
      ? t("library.emptySearch", { query: state.search })
      : state.genre !== null
        ? t("library.emptyGenre")
        : t(`library.empty.${state.view}`);

  const content =
    result.totalCount === 0 ? (
      <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-gray-300 dark:border-gray-700">
        <p className="text-gray-500">{emptyMessage}</p>
      </div>
    ) : state.view === "ARTISTS" ? (
      <div className={GRID_CLASS}>
        {result.artists.map((artist) => (
          <ArtistCard
            key={artist.id}
            name={artist.name}
            disambiguation={artist.disambiguation}
            artistType={artist.artistType}
            country={artist.country}
            thumbUrl={artist.thumbUrl}
            logoUrl={artist.logoUrl}
            href={`/music/artists/${artist.id}`}
          />
        ))}
      </div>
    ) : state.view === "GENRES" ? (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {result.genres.map((genre) => (
          <GenreCard
            key={genre.name}
            name={genre.name}
            albumCount={genre.albumCount}
          />
        ))}
      </div>
    ) : (
      <div className={GRID_CLASS}>
        {result.albums.map((album) => (
          <AlbumCard
            key={album.id}
            title={album.title}
            artistName={album.compilationArtistName ?? album.artist.name}
            year={album.year}
            typeLabel={musicTypeLabel(
              t,
              album.primaryType,
              album.secondaryTypes,
            )}
            coverUrl={album.coverUrl}
            href={`/music/albums/${album.id}`}
            badge={albumBadge(album.status, t("library.incomplete"))}
          />
        ))}
      </div>
    );

  return (
    <div className="space-y-6">
      <MusicLibraryToolbar
        state={state}
        defaults={defaults}
        phoneSyncAvailable={phoneSyncAvailable}
      />
      {content}
      <MusicLibraryPager
        state={state}
        defaults={defaults}
        page={result.page}
        totalPages={result.totalPages}
        totalCount={result.totalCount}
      />
    </div>
  );
}
