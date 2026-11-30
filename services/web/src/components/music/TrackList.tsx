import { useTranslations } from "next-intl";
import DownloadErrorLine from "@/components/downloads/DownloadErrorLine";
import AcquireTrackButton from "@/components/music/AcquireTrackButton";
import TrackCorrectionButton from "@/components/music/TrackCorrectionButton";
import StatusBadge from "@/components/status/StatusBadge";
import { formatTrackDuration } from "@/lib/music-duration";
import type { MusicTrack } from "@/types/music";

type Props = {
  tracks: MusicTrack[];
  owned: boolean;
  albumArtist: string;
};

const TH_CLASS =
  "px-3 py-2 text-left text-theme-sm font-medium text-gray-500 dark:text-gray-400";

// Spec 126, REQ-2
function canAcquire(track: MusicTrack): boolean {
  return track.status === "MISSING" || track.status === "ERROR";
}

// Spec 126, REQ-6
function canCorrect(track: MusicTrack): boolean {
  switch (track.status) {
    case "DOWNLOADING":
    case "DOWNLOADED":
      return track.youtubeVideoId !== null;
    case "ERROR":
      return true;
    default:
      return false;
  }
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

// Spec 125, REQ-9 REQ-14; Spec 126, REQ-1 REQ-2 REQ-6; Spec 127, REQ-7 REQ-9; Spec 128, REQ-12 REQ-13
export default function TrackList({ tracks, owned, albumArtist }: Props) {
  const t = useTranslations("music.album");
  const tAcquisition = useTranslations("music.acquisition");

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
                  <th className={`${TH_CLASS} w-36`}>
                    {tAcquisition("statusHeader")}
                  </th>
                  <th className={`${TH_CLASS} w-24 text-right`}>
                    {t("duration")}
                  </th>
                  {owned && <th className={`${TH_CLASS} w-px`} />}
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
                      {track.artistCredit !== null &&
                        track.artistCredit !== albumArtist && (
                          <div className="text-theme-sm text-gray-500 dark:text-gray-400">
                            {track.artistCredit}
                          </div>
                        )}
                      {track.libraryPath !== null && (
                        <div
                          className="max-w-md truncate font-mono text-theme-xs text-gray-500 dark:text-gray-400"
                          title={track.libraryPath}
                        >
                          {track.libraryPath}
                        </div>
                      )}
                      {track.lastError && (
                        <DownloadErrorLine error={track.lastError} />
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge status={track.status} />
                      {track.audioConversion !== null && (
                        <div className="mt-1 text-theme-xs text-gray-500 dark:text-gray-400">
                          {tAcquisition.has(
                            `audioConversion.${track.audioConversion}`,
                          )
                            ? tAcquisition(
                                `audioConversion.${track.audioConversion}`,
                              )
                            : track.audioConversion}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right text-gray-500 tabular-nums dark:text-gray-400">
                      {formatTrackDuration(track.durationMs)}
                    </td>
                    {owned && (
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-start justify-end gap-2">
                          {canCorrect(track) && (
                            <TrackCorrectionButton
                              trackId={track.id}
                              trackTitle={track.title}
                            />
                          )}
                          {canAcquire(track) && (
                            <AcquireTrackButton trackId={track.id} />
                          )}
                        </div>
                      </td>
                    )}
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
