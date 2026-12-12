// Spec 126, REQ-12
export const MUSIC_QUEUE = 'music';
export const MUSIC_TRACK_JOB = 'music-track';
export type MusicTrackJob = { trackDownloadId: number };
// Spec 161, NFR-4
export const MUSIC_YOUTUBE_PLAYLIST_JOB = 'music-youtube-playlist';
export type MusicYoutubePlaylistJob = { youtubePlaylistReadId: number };
export const MUSIC_CANCEL_CHANNEL = 'music:cancel';
// Spec 162, NFR-4
export const MUSIC_DISC_VIDEO_JOB = 'music-disc-video';
export type MusicDiscVideoJob = { discVideoDownloadId: number };
export type MusicCancelMessage = {
  trackDownloadId?: number;
  discVideoDownloadId?: number;
};
