"use client";

import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  getMusicArtistChoicesAction,
  setMusicTrackDetailsAction,
} from "@/actions/music";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { allowedArtistImage } from "@/lib/artist-image";
import type {
  MusicArtistChoice,
  MusicTrack,
  MusicTrackArtistInput,
} from "@/types/music";

type Props = {
  track: MusicTrack;
  onClose: () => void;
};

type Chip = { artistId: string | null; name: string };

const MAX_TITLE_LENGTH = 1024;
const MAX_ARTISTS = 10;
const MIN_QUERY_LENGTH = 2;
const SEARCH_DELAY_MS = 250;
const CLOSING_KEYS = ["error.music.not_found", "error.music.not_available"];

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

const INPUT_CLASS =
  "h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800";

const ICON_BUTTON_CLASS =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-30 dark:text-gray-400 dark:hover:bg-white/5";

function toInput(chip: Chip): MusicTrackArtistInput {
  return chip.artistId === null
    ? { name: chip.name }
    : { artistId: Number(chip.artistId) };
}

// Spec 173, REQ-2 REQ-3 REQ-4 REQ-5 REQ-6
export default function TrackEditModal({ track, onClose }: Props) {
  const t = useTranslations("music.trackEdit");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [title, setTitle] = useState(track.title);
  const [chips, setChips] = useState<Chip[]>(() =>
    (track.artistsEdited ? track.artists : track.catalogArtists).map(
      (entry) => ({
        artistId: entry.artist?.id ?? null,
        name: entry.name,
      }),
    ),
  );
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MusicArtistChoice[]>([]);
  const [searched, setSearched] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  useEffect(() => {
    const text = query.trim();
    if (text.length < MIN_QUERY_LENGTH) {
      setResults([]);
      setSearched(false);
      return;
    }
    let stale = false;
    const timer = setTimeout(() => {
      getMusicArtistChoicesAction(text)
        .then((result) => {
          if (stale) return;
          if ("error" in result) {
            setResults([]);
            setError(result.error);
            return;
          }
          setResults(result.choices);
          setSearched(true);
        })
        .catch((err) => {
          console.error("Error al buscar artistas:", err);
          if (!stale) setError(tErrors("network.connectionFailed"));
        });
    }, SEARCH_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, tErrors]);

  const addChip = (choice: MusicArtistChoice) => {
    if (chips.some((chip) => chip.artistId === choice.id)) return;
    if (chips.length >= MAX_ARTISTS) return;
    setChips([...chips, { artistId: choice.id, name: choice.name }]);
    setQuery("");
    setResults([]);
    setSearched(false);
  };

  const removeChip = (index: number) =>
    setChips(chips.filter((_, at) => at !== index));

  const moveChip = (index: number, delta: number) => {
    const next = [...chips];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setChips(next);
  };

  const submit = async (
    nextTitle: string | null,
    artists: MusicTrackArtistInput[] | null,
  ) => {
    setIsPending(true);
    setError(null);
    try {
      const result = await setMusicTrackDetailsAction(
        track.id,
        nextTitle,
        artists,
      );
      if ("error" in result) {
        setError(result.error);
        if (result.errorKey && CLOSING_KEYS.includes(result.errorKey)) {
          onClose();
          router.refresh();
        }
        return;
      }
      onClose();
      router.refresh();
    } catch (err) {
      console.error("Error al guardar el tema:", err);
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsPending(false);
    }
  };

  const edited = track.titleEdited || track.artistsEdited;
  const visibleResults = results.filter(
    (choice) => !chips.some((chip) => chip.artistId === choice.id),
  );

  return (
    <Modal isOpen onClose={onClose} className="max-w-[560px] m-4">
      <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
        <div className="px-2 pr-14">
          <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90">
            {t("editTrack")}
          </h4>
        </div>
        <div className="px-2 space-y-5">
          {error && (
            <p role="alert" className={ERROR_CLASS}>
              {error}
            </p>
          )}
          <div className="space-y-1">
            <label
              htmlFor="track-edit-title"
              className="font-medium text-gray-800 dark:text-white/90"
            >
              {t("title")}
            </label>
            <input
              id="track-edit-title"
              type="text"
              value={title}
              autoComplete="off"
              maxLength={MAX_TITLE_LENGTH}
              disabled={isPending}
              onChange={(event) => setTitle(event.target.value)}
              className={INPUT_CLASS}
            />
            <p className="break-words text-theme-sm text-gray-500 dark:text-gray-400">
              {t("catalogTitle", { title: track.catalogTitle })}
            </p>
          </div>
          <div className="space-y-2">
            <p className="font-medium text-gray-800 dark:text-white/90">
              {t("artists")}
            </p>
            <ul className="space-y-1">
              {chips.map((chip, index) => (
                <li
                  key={chip.artistId ?? `name:${chip.name}`}
                  className="flex items-center gap-1 rounded-lg bg-gray-100 pl-3 dark:bg-white/5"
                >
                  <span className="min-w-0 flex-1 break-words text-gray-800 dark:text-white/90">
                    {chip.name}
                  </span>
                  <button
                    type="button"
                    className={ICON_BUTTON_CLASS}
                    disabled={isPending || index === 0}
                    aria-label={t("moveUp", { artist: chip.name })}
                    onClick={() => moveChip(index, -1)}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    type="button"
                    className={ICON_BUTTON_CLASS}
                    disabled={isPending || index === chips.length - 1}
                    aria-label={t("moveDown", { artist: chip.name })}
                    onClick={() => moveChip(index, 1)}
                  >
                    <ArrowDown size={16} />
                  </button>
                  <button
                    type="button"
                    className={ICON_BUTTON_CLASS}
                    disabled={isPending}
                    aria-label={t("removeArtist", { artist: chip.name })}
                    onClick={() => removeChip(index)}
                  >
                    <X size={16} />
                  </button>
                </li>
              ))}
            </ul>
            <input
              type="text"
              value={query}
              autoComplete="off"
              disabled={isPending || chips.length >= MAX_ARTISTS}
              placeholder={t("searchArtist")}
              aria-label={t("searchArtist")}
              onChange={(event) => setQuery(event.target.value)}
              className={INPUT_CLASS}
            />
            {visibleResults.length > 0 && (
              <ul className="max-h-60 overflow-y-auto rounded-lg border border-gray-200 dark:border-gray-700">
                {visibleResults.map((choice) => {
                  const photo = allowedArtistImage(choice.thumbUrl);
                  return (
                    <li key={choice.id}>
                      <button
                        type="button"
                        onClick={() => addChip(choice)}
                        className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-gray-50 dark:hover:bg-white/5"
                      >
                        {photo ? (
                          // biome-ignore lint/performance/noImgElement: hotlinked artist photo
                          <img
                            src={photo}
                            alt=""
                            className="size-8 shrink-0 rounded-full object-cover"
                          />
                        ) : (
                          <span className="size-8 shrink-0 rounded-full bg-gray-200 dark:bg-gray-700" />
                        )}
                        <span className="min-w-0 break-words text-gray-800 dark:text-white/90">
                          {choice.name}
                          {choice.disambiguation && (
                            <span className="text-theme-sm text-gray-500 dark:text-gray-400">
                              {" "}
                              ({choice.disambiguation})
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {searched && visibleResults.length === 0 && (
              <p className="text-theme-sm text-gray-500 dark:text-gray-400">
                {t("noResults")}
              </p>
            )}
          </div>
          {confirmReset && (
            <div className="space-y-3 rounded-lg bg-warning-50 p-3 dark:bg-warning-500/10">
              <p className="text-base text-warning-600">{t("resetConfirm")}</p>
              <div className="flex gap-3">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isPending}
                  onClick={() => setConfirmReset(false)}
                >
                  {t("cancel")}
                </Button>
                <Button
                  size="sm"
                  disabled={isPending}
                  onClick={() => submit(null, null)}
                >
                  {t("reset")}
                </Button>
              </div>
            </div>
          )}
        </div>
        <div className="mt-6 flex flex-wrap items-center justify-end gap-3 px-2">
          {edited && !confirmReset && (
            <Button
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={() => setConfirmReset(true)}
            >
              {t("reset")}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            disabled={isPending || chips.length === 0}
            onClick={() => submit(title, chips.map(toInput))}
          >
            {t("save")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
