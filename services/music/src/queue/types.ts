// Spec 126, REQ-12
export const MUSIC_QUEUE = 'music';
export const MUSIC_TRACK_JOB = 'music-track';
export type MusicTrackJob = { trackDownloadId: number };
export const MUSIC_CANCEL_CHANNEL = 'music:cancel';
export type MusicCancelMessage = { trackDownloadId: number };
