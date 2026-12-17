// Spec 126, REQ-7
export const DOWNLOAD_FIELDS = `
  mediaSourceId
  infoHash
  kind
  label
  releaseTitle
  movieId
  seasonId
  episodeId
  seasonNumber
  showId
  showTitle
  owned
  status
  torrentState
  downloadProgress
  encodeProgress
  compressionEnabled
  downloadSpeed
  encodeSpeed
  lastError {
    stage
    key
    params
    message
  }
  retryable
  lostRace
  readAt
  retiredAt
  jobs {
    processJobId
    label
    episodeId
    seasonNumber
    episodeNumber
    status
    progress
    encodeSpeed
    lastError {
      stage
      key
      params
      message
    }
    retryable
  }
  musicAlbumId
  musicAlbumTitle
  musicArtistName
  discNumber
  musicTracks {
    id
    trackId
    discNumber
    position
    title
    status
    progress
    lastError {
      stage
      key
      params
      message
    }
    retryable
    filingHeldUntil
    trackDurationMs
    matchedByHand
  }
  awaitingFileSelection
  unmatchedFiles
  assignableFiles {
    path
    durationMs
  }
  sharedWithAlbums
`;
