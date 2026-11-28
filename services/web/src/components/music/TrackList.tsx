import { useTranslations } from "next-intl";
import type { MusicTrack } from "@/types/music";

type Props = {
  tracks: MusicTrack[];
};

const TH_CLASS =
  "px-3 py-2 text-left text-theme-sm font-medium text-gray-500 dark:text-gray-400";

function formatDuration(ms: number | null): string {
  if (ms === null) return "—";
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

function groupByDisc(tracks: MusicTrack[]): [number, MusicTrack[]][] {
  const discs = new Map<number, MusicTrack[]>();
  for (const track of tracks) {
    const disc = discs.get(track.discNumber) ?? [];
    disc.push(track);
    discs.set(track.discNumber, disc);
  }
  return [...discs.entries()]
    .sort(([a], [b]) => a - b)
    .map(([disc, list]) => [
      disc,
      [...list].sort((a, b) => a.position - b.position),
    ]);
}

// Spec 125, REQ-9 REQ-14
export default function TrackList({ tracks }: Props) {
  const t = useTranslations("music.album");

  if (tracks.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-gray-300 px-4 py-6 text-center text-gray-500 dark:border-gray-700">
        {t("tracksPending")}
      </p>
    );
  }

  const discs = groupByDisc(tracks);
  const multiDisc = discs.length > 1;

  return (
    <div className="space-y-6">
      {discs.map(([disc, discTracks]) => (
        <section key={disc} className="space-y-2">
          {multiDisc && (
            <h3 className="font-semibold text-gray-800 dark:text-white/90">
              {t("disc", { number: disc })}
            </h3>
          )}
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-gray-200 dark:border-gray-800">
                <tr>
                  <th className={`${TH_CLASS} w-12`}>{t("position")}</th>
                  <th className={TH_CLASS}>{t("title")}</th>
                  <th className={`${TH_CLASS} w-24 text-right`}>
                    {t("duration")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {discTracks.map((track) => (
                  <tr key={track.id}>
                    <td className="px-3 py-2 text-gray-500 tabular-nums dark:text-gray-400">
                      {track.position}
                    </td>
                    <td className="px-3 py-2 text-gray-800 dark:text-white/90">
                      {track.title}
                    </td>
                    <td className="px-3 py-2 text-right text-gray-500 tabular-nums dark:text-gray-400">
                      {formatDuration(track.durationMs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
