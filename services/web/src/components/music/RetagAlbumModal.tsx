"use client";

import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  getMusicGenreSuggestionsAction,
  retagMusicAlbumAction,
  setMusicAlbumGenresAction,
  setMusicAlbumTitleAction,
} from "@/actions/music";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { musicGenreLabel } from "@/lib/music-params";

type Props = {
  albumId: string;
  artistId: string;
  title: string;
  catalogTitle: string;
  titleEdited: boolean;
  genres: string[];
  genresEdited: boolean;
  onClose: () => void;
};

const MAX_TITLE_LENGTH = 512;
const MAX_GENRES = 10;
const MAX_GENRE_LENGTH = 191;
const MAX_MATCHES = 6;

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

const NOTICE_CLASS =
  "text-base text-warning-600 bg-warning-50 dark:bg-warning-500/10 p-3 rounded-lg";

const ICON_BUTTON_CLASS =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-30 dark:text-gray-400 dark:hover:bg-white/5";

const NOTICE_KEYS = ["error.music.retag_running", "error.music.retag_busy"];

function withGenre(list: string[], name: string): string[] {
  const trimmed = name.trim();
  if (!trimmed) return list;
  const lower = trimmed.toLowerCase();
  if (list.some((genre) => genre.toLowerCase() === lower)) return list;
  return [...list, trimmed];
}

// Spec 144, REQ-1 REQ-4 REQ-5
export default function RetagAlbumModal({
  albumId,
  artistId,
  title,
  catalogTitle,
  titleEdited,
  genres,
  genresEdited,
  onClose,
}: Props) {
  const t = useTranslations("music.retag");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [saved, setSaved] = useState(genres);
  const [list, setList] = useState(genres);
  const [titleDraft, setTitleDraft] = useState(title);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<{ text: string; key?: string } | null>(
    null,
  );
  const [isPending, setIsPending] = useState(false);

  const [suggestions, setSuggestions] = useState<{
    artist: string[];
    all: string[];
  }>({ artist: [], all: [] });

  useEffect(() => {
    getMusicGenreSuggestionsAction(artistId)
      .then(setSuggestions)
      .catch((err) => console.error("Error al sugerir géneros:", err));
  }, [artistId]);

  const used = new Set(list.map((genre) => genre.toLowerCase()));
  const unused = (names: string[]) =>
    names.filter((name) => !used.has(name.toLowerCase()));
  const typed = draft.trim().toLowerCase();
  const known = suggestions.all.find((name) => name.toLowerCase() === typed);
  const pending = withGenre(list, known ?? draft);
  const artistGenres = unused(suggestions.artist);
  const matches = typed
    ? unused(suggestions.all)
        .filter(
          (name) =>
            name.toLowerCase() !== typed &&
            musicGenreLabel(name).toLowerCase().includes(typed),
        )
        .slice(0, MAX_MATCHES)
    : [];
  const changed =
    pending.length !== saved.length ||
    pending.some((genre, index) => genre !== saved[index]);

  const titleChanged = titleDraft.trim() !== title;

  const addDraft = () => {
    setList(pending);
    setDraft("");
  };

  const move = (index: number, offset: number) => {
    const next = [...list];
    const [genre] = next.splice(index, 1);
    next.splice(index + offset, 0, genre);
    setList(next);
  };

  const fail = (result: { error: string; errorKey?: string }) => {
    setError({ text: result.error, key: result.errorKey });
    const keepOpen = [
      "error.music.genres_invalid",
      "error.music.title_invalid",
      "error.music.rename_target_exists",
    ];
    if (!result.errorKey || !keepOpen.includes(result.errorKey))
      router.refresh();
  };

  const run = async (task: () => Promise<void>) => {
    setIsPending(true);
    setError(null);
    try {
      await task();
    } catch (err) {
      console.error("Error al actualizar las etiquetas:", err);
      setError({ text: tErrors("network.connectionFailed") });
    } finally {
      setIsPending(false);
    }
  };

  const save = async (value: string[] | null): Promise<boolean> => {
    const result = await setMusicAlbumGenresAction(albumId, value);
    if ("error" in result) {
      fail(result);
      return false;
    }
    setSaved(result.genres);
    setList(result.genres);
    setDraft("");
    return true;
  };

  const finish = () => {
    onClose();
    router.refresh();
  };

  const handleSave = () =>
    run(async () => {
      if (await save(pending)) finish();
    });

  const handleReset = () =>
    run(async () => {
      if (await save(null)) finish();
    });

  const saveTitle = async (value: string | null): Promise<boolean> => {
    const result = await setMusicAlbumTitleAction(albumId, value);
    if ("error" in result) {
      fail(result);
      return false;
    }
    return true;
  };

  const handleRestoreTitle = () =>
    run(async () => {
      if (await saveTitle(null)) finish();
    });

  const handleRetag = () =>
    run(async () => {
      if (changed && !(await save(pending))) return;
      if (titleChanged) {
        if (await saveTitle(titleDraft.trim())) finish();
        return;
      }
      const result = await retagMusicAlbumAction(albumId);
      if ("error" in result) {
        fail(result);
        return;
      }
      finish();
    });

  return (
    <Modal isOpen onClose={onClose} className="max-w-[640px] m-4">
      <div className="relative flex w-full max-h-[90dvh] flex-col overflow-hidden p-4 bg-white rounded-3xl dark:bg-gray-900 lg:p-11">
        <div className="shrink-0 px-2 pr-14">
          <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90">
            {t("title")}
          </h4>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto no-scrollbar px-2 space-y-5">
          {error && (
            <p
              role="alert"
              className={
                error.key && NOTICE_KEYS.includes(error.key)
                  ? NOTICE_CLASS
                  : ERROR_CLASS
              }
            >
              {error.text}
            </p>
          )}
          <p className="text-gray-600 dark:text-gray-300">{t("body")}</p>
          <div className="space-y-2">
            <label
              htmlFor="retag-album-title"
              className="font-medium text-gray-800 dark:text-white/90"
            >
              {t("albumTitle")}
            </label>
            <input
              id="retag-album-title"
              type="text"
              value={titleDraft}
              autoComplete="off"
              maxLength={MAX_TITLE_LENGTH}
              disabled={isPending}
              onChange={(event) => setTitleDraft(event.target.value)}
              className="h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800"
            />
            <p className="text-theme-sm text-gray-500 dark:text-gray-400">
              {t("titleHint")}
            </p>
            {titleEdited && (
              <div className="flex flex-wrap items-center gap-3">
                <p className="min-w-0 break-words text-theme-sm text-gray-500 dark:text-gray-400">
                  {t("catalogTitle", { title: catalogTitle })}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isPending}
                  onClick={handleRestoreTitle}
                >
                  {t("restoreTitle")}
                </Button>
              </div>
            )}
          </div>
          <div className="space-y-2">
            <p className="font-medium text-gray-800 dark:text-white/90">
              {t("genres")}
            </p>
            {list.length === 0 ? (
              <p className="text-gray-500 dark:text-gray-400">{t("empty")}</p>
            ) : (
              <ol className="space-y-2">
                {list.map((genre, index) => (
                  <li
                    key={genre}
                    className="flex items-center gap-1 rounded-lg border border-gray-200 py-1 pr-1 pl-4 dark:border-gray-800"
                  >
                    <span className="min-w-0 flex-1 break-words text-gray-800 dark:text-white/90">
                      {musicGenreLabel(genre)}
                    </span>
                    <button
                      type="button"
                      aria-label={t("moveUp", { genre })}
                      disabled={isPending || index === 0}
                      onClick={() => move(index, -1)}
                      className={ICON_BUTTON_CLASS}
                    >
                      <ArrowUp size={18} />
                    </button>
                    <button
                      type="button"
                      aria-label={t("moveDown", { genre })}
                      disabled={isPending || index === list.length - 1}
                      onClick={() => move(index, 1)}
                      className={ICON_BUTTON_CLASS}
                    >
                      <ArrowDown size={18} />
                    </button>
                    <button
                      type="button"
                      aria-label={t("removeGenre", { genre })}
                      disabled={isPending}
                      onClick={() =>
                        setList(list.filter((item) => item !== genre))
                      }
                      className={ICON_BUTTON_CLASS}
                    >
                      <X size={18} />
                    </button>
                  </li>
                ))}
              </ol>
            )}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={draft}
                autoComplete="off"
                maxLength={MAX_GENRE_LENGTH}
                aria-label={t("inputLabel")}
                placeholder={t("placeholder")}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  if (list.length < MAX_GENRES) addDraft();
                }}
                className="h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800"
              />
              <Button
                size="sm"
                variant="outline"
                disabled={
                  isPending || !draft.trim() || list.length >= MAX_GENRES
                }
                onClick={addDraft}
              >
                {t("add")}
              </Button>
            </div>
            {matches.length > 0 && list.length < MAX_GENRES && (
              <ul className="overflow-hidden rounded-lg border border-gray-200 py-1 dark:border-gray-700">
                {matches.map((name) => (
                  <li key={name}>
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => {
                        setList(withGenre(list, name));
                        setDraft("");
                      }}
                      className="block w-full px-4 py-2 text-left text-gray-800 hover:bg-gray-100 max-md:min-h-11 dark:text-gray-100 dark:hover:bg-white/10"
                    >
                      {musicGenreLabel(name)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-theme-sm text-gray-500 dark:text-gray-400">
              {t("hint")}
            </p>
            {artistGenres.length > 0 && (
              <div className="space-y-2 pt-2">
                <p className="text-theme-sm font-medium text-gray-700 dark:text-gray-300">
                  {t("artistGenres")}
                </p>
                <ul className="flex flex-wrap gap-2">
                  {artistGenres.map((name) => (
                    <li key={name}>
                      <button
                        type="button"
                        disabled={isPending || list.length >= MAX_GENRES}
                        onClick={() => setList(withGenre(list, name))}
                        className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-3 py-1 text-theme-sm font-medium text-gray-700 hover:bg-gray-200 disabled:cursor-not-allowed disabled:opacity-40 max-md:min-h-11 dark:bg-white/5 dark:text-white/80 dark:hover:bg-white/10"
                      >
                        <Plus size={14} />
                        {musicGenreLabel(name)}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {genresEdited && (
            <Button
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={handleReset}
            >
              {t("reset")}
            </Button>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-3 px-2 pt-6 lg:justify-end">
          <Button size="sm" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={isPending || !changed}
            onClick={handleSave}
          >
            {t("save")}
          </Button>
          <Button size="sm" disabled={isPending} onClick={handleRetag}>
            {isPending ? t("saving") : t("confirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
