"use client";

import { ListMusic, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import {
  importSpotifyLinkAction,
  importYoutubeLinkAction,
} from "@/actions/music-playlists";
import YoutubeListKindModal from "@/components/music/YoutubeListKindModal";
import YoutubeNoticeModal from "@/components/music/YoutubeNoticeModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";
import { playlistEntrySearchHref } from "@/lib/music-playlist";
import { isSpotifyTrackLink } from "@/lib/spotify-link";
import { hasAcceptedYoutubeNotice } from "@/lib/youtube-notice";
import {
  isYoutubeLink,
  isYoutubePlaylistLink,
} from "@/lib/youtube-playlist-link";
import { MUSIC_PLAYLIST_ERROR_KEYS } from "@/types/music";

const INPUT_CLASS =
  "h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800";

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

// Spec 129, REQ-1 REQ-2 REQ-14 REQ-15 REQ-16 REQ-17 AC-1 AC-5 AC-6 AC-7 AC-18; Spec 152, REQ-5 AC-3
export default function PlaylistImportBar() {
  const t = useTranslations("music.playlists.import");
  const router = useRouter();
  const notice = useModal();
  const listKind = useModal();
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [searchHref, setSearchHref] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const runImport = async (asAlbum = false) => {
    const value = url.trim();
    if (!value) return;
    setIsPending(true);
    setError(null);
    setSearchHref(null);
    try {
      if (isYoutubeLink(value)) {
        const youtube = await importYoutubeLinkAction(value, asAlbum);
        if ("error" in youtube) {
          setError(youtube.error || t("errorDefault"));
          return;
        }
        if (youtube.kind === "ALBUM") {
          setUrl("");
          router.refresh();
          return;
        }
        router.push(youtube.href);
        return;
      }
      const result = await importSpotifyLinkAction(value);
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        const noMatch =
          result.errorKey === MUSIC_PLAYLIST_ERROR_KEYS.spotifyAlbumNoMatch ||
          result.errorKey === MUSIC_PLAYLIST_ERROR_KEYS.noMatch;
        if (noMatch && result.artist && result.name) {
          setSearchHref(playlistEntrySearchHref(result.artist, result.name));
        }
        return;
      }
      router.push(result.href);
    } catch (err) {
      console.error("Playlist import failed:", err);
      setError(t("errorDefault"));
    } finally {
      setIsPending(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = url.trim();
    if (!value) return;
    if (isYoutubePlaylistLink(value)) {
      listKind.openModal();
      return;
    }
    if (isSpotifyTrackLink(value) && !hasAcceptedYoutubeNotice()) {
      notice.openModal();
      return;
    }
    void runImport();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <label
        htmlFor="spotify-playlist-url"
        className="block font-medium text-gray-700 dark:text-gray-300"
      >
        {t("label")}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="spotify-playlist-url"
          type="text"
          inputMode="url"
          autoComplete="off"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder={t("placeholder")}
          className={INPUT_CLASS}
        />
        <Button
          size="sm"
          type="submit"
          disabled={isPending || !url.trim()}
          startIcon={<ListMusic size={18} />}
        >
          {isPending ? t("submitting") : t("submit")}
        </Button>
      </div>
      <p className="text-theme-sm text-gray-500 dark:text-gray-400">
        {t("hint")}
      </p>
      {error && (
        <p role="alert" className={ERROR_CLASS}>
          {error}
        </p>
      )}
      {error && searchHref && (
        <Link
          href={searchHref}
          className="inline-flex items-center gap-1 text-brand-500 hover:text-brand-600 max-md:min-h-11"
        >
          <Search size={16} />
          {t("searchByHand")}
        </Link>
      )}
      <YoutubeListKindModal
        isOpen={listKind.isOpen}
        onPick={(asAlbum) => {
          listKind.closeModal();
          void runImport(asAlbum);
        }}
        onClose={listKind.closeModal}
      />
      <YoutubeNoticeModal
        isOpen={notice.isOpen}
        onAccept={() => void runImport()}
        onClose={notice.closeModal}
      />
    </form>
  );
}
