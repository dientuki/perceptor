"use client";

import { ArrowLeft, RefreshCw, Search, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";
import {
  addMusicAlbumAction,
  getMusicAlbum,
  searchMusicForPage,
} from "@/actions/music";
import { setMusicPlaylistEntryTrackAction } from "@/actions/music-playlists";
import MusicCover from "@/components/music/MusicCover";
import PlaylistSyncButton from "@/components/music/PlaylistSyncButton";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { musicBrainzAlbums, referenceOf } from "@/lib/music-catalog";
import { formatTrackDuration } from "@/lib/music-duration";
import { playlistEntrySearchText } from "@/lib/music-playlist";
import {
  acceptYoutubeNotice,
  hasAcceptedYoutubeNotice,
} from "@/lib/youtube-notice";
import {
  MUSIC_PLAYLIST_ERROR_KEYS,
  type MusicAlbum,
  type MusicAlbumSearchResult,
} from "@/types/music";

type Props = {
  playlistId: string;
  position: number;
  spotifyTrackId: string;
  title: string;
  artistLine: string;
  onClose: () => void;
};

type DialogError = { message: string; key: string | null };

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

const INPUT_CLASS =
  "h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800";

const PICK_CLASS =
  "inline-flex items-center rounded-lg bg-white px-3 py-1.5 text-theme-sm font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 max-md:min-h-11 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-white/[0.03]";

// Spec 129, REQ-8b REQ-10b REQ-14 AC-4b AC-4c
export default function PlaylistEntryCorrectionModal({
  playlistId,
  position,
  spotifyTrackId,
  title,
  artistLine,
  onClose,
}: Props) {
  const t = useTranslations("music.playlists.correction");
  const tNotice = useTranslations("music.notice");
  const tAlbum = useTranslations("music.album");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const initialQuery = playlistEntrySearchText(artistLine, title);

  const [query, setQuery] = useState(initialQuery);
  const [albums, setAlbums] = useState<MusicAlbumSearchResult[] | null>(null);
  const [isSearching, setIsSearching] = useState(true);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [album, setAlbum] = useState<MusicAlbum | null>(null);
  const [isReloading, setIsReloading] = useState(false);
  const [trackId, setTrackId] = useState<string | null>(null);
  const [error, setError] = useState<DialogError | null>(null);
  const [confirmingNotice, setConfirmingNotice] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const connectionFailed = tErrors("network.connectionFailed");

  useEffect(() => {
    let cancelled = false;
    searchMusicForPage(initialQuery)
      .then((outcome) => {
        if (cancelled) return;
        if ("error" in outcome) {
          setError({ message: outcome.error, key: outcome.errorKey ?? null });
          setAlbums([]);
          return;
        }
        setAlbums(musicBrainzAlbums(outcome.results.albums));
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Playlist correction search failed:", err);
        setError({ message: connectionFailed, key: null });
        setAlbums([]);
      })
      .finally(() => {
        if (!cancelled) setIsSearching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialQuery, connectionFailed]);

  const runSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = query.trim();
    if (!value) return;
    setIsSearching(true);
    setError(null);
    try {
      const outcome = await searchMusicForPage(value);
      if ("error" in outcome) {
        setError({ message: outcome.error, key: outcome.errorKey ?? null });
        setAlbums([]);
        return;
      }
      setAlbums(musicBrainzAlbums(outcome.results.albums));
    } catch (err) {
      console.error("Playlist correction search failed:", err);
      setError({ message: connectionFailed, key: null });
    } finally {
      setIsSearching(false);
    }
  };

  const loadAlbum = async (albumId: string): Promise<boolean> => {
    try {
      const loaded = await getMusicAlbum(Number(albumId));
      if (!loaded) {
        setError({ message: t("albumUnavailable"), key: null });
        return false;
      }
      setAlbum(loaded);
      return true;
    } catch (err) {
      console.error("Loading the album failed:", err);
      setError({ message: t("albumUnavailable"), key: null });
      return false;
    }
  };

  const openAlbum = async (result: MusicAlbumSearchResult) => {
    setOpeningId(result.sourceId);
    setError(null);
    setTrackId(null);
    try {
      let albumId = result.albumId === null ? null : String(result.albumId);
      if (!result.inLibrary || albumId === null) {
        const added = await addMusicAlbumAction(referenceOf(result));
        if ("error" in added) {
          setError({ message: added.error, key: added.errorKey ?? null });
          return;
        }
        albumId = added.id;
      }
      await loadAlbum(albumId);
    } catch (err) {
      console.error("Opening the album failed:", err);
      setError({ message: connectionFailed, key: null });
    } finally {
      setOpeningId(null);
    }
  };

  const reloadTracks = async () => {
    if (!album) return;
    setIsReloading(true);
    setError(null);
    try {
      await loadAlbum(album.id);
    } finally {
      setIsReloading(false);
    }
  };

  const submit = async () => {
    if (trackId === null) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await setMusicPlaylistEntryTrackAction(
        playlistId,
        position,
        spotifyTrackId,
        trackId,
      );
      if ("error" in result) {
        setError({
          message: result.error || t("errorDefault"),
          key: result.errorKey,
        });
        return;
      }
      onClose();
      router.refresh();
    } catch (err) {
      console.error("Playlist entry correction failed:", err);
      setError({ message: t("errorDefault"), key: null });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = () => {
    if (trackId === null) return;
    if (hasAcceptedYoutubeNotice()) {
      void submit();
      return;
    }
    setConfirmingNotice(true);
  };

  const acceptNotice = () => {
    acceptYoutubeNotice();
    setConfirmingNotice(false);
    void submit();
  };

  const discs = album
    ? [...new Set(album.tracks.map((track) => track.discNumber))].sort(
        (a, b) => a - b,
      )
    : [];

  return (
    <Modal isOpen onClose={onClose} className="max-w-[800px] m-4">
      <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
        <div className="px-2 pr-14">
          <h4 className="mb-2 text-2xl font-semibold text-gray-800 dark:text-white/90">
            {t("title")}
          </h4>
          <p className="mb-6 text-gray-600 dark:text-gray-300">
            {t("subtitle", { title, artist: artistLine })}
          </p>
        </div>
        <div className="px-2 space-y-5">
          {error && (
            <div className="space-y-3">
              <p role="alert" className={ERROR_CLASS}>
                {error.message}
              </p>
              {error.key === MUSIC_PLAYLIST_ERROR_KEYS.entryNotFound && (
                <PlaylistSyncButton
                  playlistId={playlistId}
                  onSynced={onClose}
                />
              )}
            </div>
          )}

          {album === null ? (
            <>
              <form onSubmit={runSearch} className="space-y-2">
                <label
                  htmlFor={`playlist-correction-${position}`}
                  className="block font-medium text-gray-700 dark:text-gray-300"
                >
                  {t("searchLabel")}
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id={`playlist-correction-${position}`}
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    className={INPUT_CLASS}
                  />
                  <Button
                    size="sm"
                    type="submit"
                    disabled={isSearching || !query.trim()}
                    startIcon={<Search size={18} />}
                  >
                    {isSearching ? t("searching") : t("search")}
                  </Button>
                </div>
              </form>
              {albums === null ? (
                <p className="text-gray-500 dark:text-gray-400">
                  {t("searching")}
                </p>
              ) : albums.length === 0 ? (
                <p className="text-gray-500 dark:text-gray-400">
                  {t("noAlbums")}
                </p>
              ) : (
                <ul className="max-h-[50vh] divide-y divide-gray-100 overflow-auto dark:divide-gray-800">
                  {albums.map((result) => (
                    <li
                      key={result.sourceId}
                      className="flex items-center gap-3 py-2"
                    >
                      <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md bg-gray-100 dark:bg-gray-800">
                        <MusicCover
                          src={result.coverUrl}
                          alt={result.title}
                          sizes="48px"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-1 font-medium text-gray-800 dark:text-white/90">
                          {result.title}
                        </p>
                        <p className="line-clamp-1 text-theme-sm text-gray-500 dark:text-gray-400">
                          {[result.artistName, result.year]
                            .filter((part) => part !== null)
                            .join(" · ")}
                          {result.inLibrary && ` · ${t("inLibrary")}`}
                        </p>
                      </div>
                      <button
                        type="button"
                        className={PICK_CLASS}
                        disabled={openingId !== null}
                        onClick={() => void openAlbum(result)}
                      >
                        {openingId === result.sourceId
                          ? t("addingAlbum")
                          : result.inLibrary
                            ? t("pickAlbum")
                            : t("addAlbum")}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  className={PICK_CLASS}
                  onClick={() => {
                    setAlbum(null);
                    setTrackId(null);
                    setConfirmingNotice(false);
                  }}
                >
                  <ArrowLeft size={16} className="mr-1" />
                  {t("back")}
                </button>
                <p className="font-medium text-gray-800 dark:text-white/90">
                  {album.title} · {album.artist.name}
                </p>
              </div>
              {album.tracks.length === 0 ? (
                <div className="space-y-3">
                  <p className="text-gray-500 dark:text-gray-400">
                    {t("tracksPending")}
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isReloading}
                    onClick={() => void reloadTracks()}
                    startIcon={<RefreshCw size={18} />}
                  >
                    {t("reloadTracks")}
                  </Button>
                </div>
              ) : (
                <fieldset className="max-h-[50vh] space-y-3 overflow-auto">
                  <legend className="sr-only">{album.title}</legend>
                  {discs.map((disc) => (
                    <div key={disc} className="space-y-1">
                      {discs.length > 1 && (
                        <p className="text-theme-sm font-medium text-gray-500 dark:text-gray-400">
                          {tAlbum("disc", { number: disc })}
                        </p>
                      )}
                      {album.tracks
                        .filter((track) => track.discNumber === disc)
                        .map((track) => (
                          <label
                            key={track.id}
                            className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-gray-50 max-md:min-h-11 dark:hover:bg-white/[0.03]"
                          >
                            <input
                              type="radio"
                              name={`playlist-correction-track-${position}`}
                              value={track.id}
                              checked={trackId === String(track.id)}
                              onChange={() => setTrackId(String(track.id))}
                              className="h-4 w-4 accent-brand-500"
                            />
                            <span className="w-8 text-gray-500 tabular-nums dark:text-gray-400">
                              {track.position}
                            </span>
                            <span className="min-w-0 flex-1 text-gray-800 dark:text-white/90">
                              {track.title}
                            </span>
                            <span className="text-theme-sm text-gray-500 tabular-nums dark:text-gray-400">
                              {formatTrackDuration(track.durationMs)}
                            </span>
                          </label>
                        ))}
                    </div>
                  ))}
                </fieldset>
              )}
              <p className="text-theme-sm text-gray-500 dark:text-gray-400">
                {t("shared")}
              </p>
              {confirmingNotice && (
                <div
                  role="alertdialog"
                  aria-labelledby="playlist-correction-notice-title"
                  className="space-y-3 rounded-lg bg-warning-50 p-4 text-warning-700 dark:bg-warning-500/10 dark:text-warning-400"
                >
                  <p
                    id="playlist-correction-notice-title"
                    className="flex items-center gap-2 font-semibold"
                  >
                    <TriangleAlert size={18} />
                    {tNotice("title")}
                  </p>
                  <p>{tNotice("body")}</p>
                  <div className="flex flex-wrap gap-3">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirmingNotice(false)}
                    >
                      {tNotice("cancel")}
                    </Button>
                    <Button size="sm" onClick={acceptNotice}>
                      {tNotice("accept")}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" type="button" onClick={onClose}>
            {t("cancel")}
          </Button>
          {album !== null && (
            <Button
              size="sm"
              type="button"
              disabled={trackId === null || isSubmitting || confirmingNotice}
              onClick={handleSubmit}
            >
              {isSubmitting ? t("submitting") : t("submit")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
