import Link from "next/link";
import { useTranslations } from "next-intl";
import DownloadErrorLine from "@/components/downloads/DownloadErrorLine";
import DiscUploadButton from "@/components/music/DiscUploadButton";
import DiscYoutubePlaylistInput from "@/components/music/DiscYoutubePlaylistInput";
import TrackAcquireButton from "@/components/music/TrackAcquireButton";
import TrackEditButton from "@/components/music/TrackEditButton";
import TrackSourceIcon from "@/components/music/TrackSourceIcon";
import StatusBadge from "@/components/status/StatusBadge";
import { formatTrackDuration } from "@/lib/music-duration";
import type {
  MusicAlbumDiscCounts,
  MusicAlbumDiscYoutubePlaylist,
  MusicTrack,
} from "@/types/music";

type Props = {
  tracks: MusicTrack[];
  owned: boolean;
  albumArtist: string;
  albumId: string;
  discPlaylists: MusicAlbumDiscYoutubePlaylist[];
  albumTitle: string;
  discCounts: MusicAlbumDiscCounts[];
  otherOwners: number;
};

const TH_CLASS =
  "px-3 py-2 text-left text-theme-sm font-medium text-gray-500 dark:text-gray-400";

// Spec 170, REQ-1
function canAcquire(track: MusicTrack): boolean {
  switch (track.status) {
    case "MISSING":
    case "ERROR":
    case "DOWNLOADED":
    case "COMPLETED":
      return true;
    case "DOWNLOADING":
      return track.youtubeVideoId !== null;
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

// Spec 125, REQ-9 REQ-14; Spec 126, REQ-1 REQ-2 REQ-6; Spec 128, REQ-12; Spec 131, REQ-2; Spec 154, REQ-10 REQ-11; Spec 161, REQ-16; Spec 169, REQ-6; Spec 170, REQ-1; Spec 172, REQ-1
export default function TrackList({
  tracks,
  owned,
  albumArtist,
  albumId,
  discPlaylists,
  albumTitle,
  discCounts,
  otherOwners,
}: Props) {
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
          {owned && (
            <DiscYoutubePlaylistInput
              albumId={albumId}
              discNumber={disc}
              playlist={
                discPlaylists.find((item) => item.discNumber === disc) ?? null
              }
              leading={
                multiDisc ? (
                  <DiscUploadButton
                    albumId={albumId}
                    albumTitle={albumTitle}
                    artistName={albumArtist}
                    discNumber={disc}
                    counts={
                      discCounts.find((item) => item.discNumber === disc) ??
                      null
                    }
                    otherOwners={otherOwners}
                  />
                ) : undefined
              }
            />
          )}
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-gray-200 dark:border-gray-800">
                <tr>
                  <th className={`${TH_CLASS} w-12`}>{t("position")}</th>
                  <th className={`${TH_CLASS} w-px`} />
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
                    {/* Spec 173, REQ-1 */}
                    <td className="px-1 py-2">
                      {owned && <TrackEditButton track={track} />}
                    </td>
                    <td className="px-3 py-2 text-gray-800 dark:text-white/90">
                      {track.title}
                      {track.titleEdited && (
                        <div className="text-theme-sm text-gray-500 dark:text-gray-400">
                          {track.catalogTitle}
                        </div>
                      )}
                      {track.artists.length > 0 ? (
                        <div className="text-theme-sm text-gray-500 dark:text-gray-400">
                          {track.artists.map((credit, index) => (
                            <span
                              key={`${credit.name}-${credit.artist?.id ?? ""}`}
                            >
                              {index > 0 && ", "}
                              {credit.artist ? (
                                <Link
                                  href={`/music/artists/${credit.artist.id}`}
                                  className="text-brand-500 hover:text-brand-600 max-md:inline-flex max-md:min-h-11 max-md:items-center"
                                >
                                  {credit.name}
                                </Link>
                              ) : (
                                credit.name
                              )}
                            </span>
                          ))}
                        </div>
                      ) : (
                        track.artistCredit !== null &&
                        track.artistCredit !== albumArtist && (
                          <div className="text-theme-sm text-gray-500 dark:text-gray-400">
                            {track.artistCredit}
                          </div>
                        )
                      )}
                      {track.lastError && (
                        <DownloadErrorLine error={track.lastError} />
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <StatusBadge status={track.status} />
                        <TrackSourceIcon source={track.source} />
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right text-gray-500 tabular-nums dark:text-gray-400">
                      {formatTrackDuration(track.durationMs)}
                    </td>
                    {owned && (
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-start justify-end gap-2">
                          {canAcquire(track) && (
                            <TrackAcquireButton
                              trackId={track.id}
                              trackTitle={track.title}
                              durationMs={track.durationMs}
                              status={track.status}
                            />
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
