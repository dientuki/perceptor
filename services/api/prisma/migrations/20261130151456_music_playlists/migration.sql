-- CreateTable
CREATE TABLE `user_music_playlists` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` VARCHAR(191) NOT NULL,
    `spotifyId` VARCHAR(22) NOT NULL,
    `name` VARCHAR(512) NOT NULL,
    `ownerName` VARCHAR(512) NULL,
    `coverUrl` VARCHAR(1000) NULL,
    `syncState` ENUM('SYNCING', 'READY', 'FAILED') NOT NULL DEFAULT 'SYNCING',
    `possiblyTruncated` BOOLEAN NOT NULL DEFAULT false,
    `lastSyncedAt` DATETIME(3) NULL,
    `lastErrorKey` VARCHAR(100) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `user_music_playlists_userId_spotifyId_key`(`userId`, `spotifyId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_music_playlist_entries` (
    `playlistId` INTEGER NOT NULL,
    `position` INTEGER NOT NULL,
    `spotifyTrackId` VARCHAR(22) NOT NULL,
    `title` VARCHAR(1024) NOT NULL,
    `artistLine` VARCHAR(1024) NOT NULL,
    `durationMs` INTEGER NULL,
    `errorKey` VARCHAR(100) NULL,

    INDEX `user_music_playlist_entries_spotifyTrackId_idx`(`spotifyTrackId`),
    PRIMARY KEY (`playlistId`, `position`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `spotify_track_matches` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `spotifyTrackId` VARCHAR(22) NOT NULL,
    `trackId` INTEGER NOT NULL,
    `chosenByUser` BOOLEAN NOT NULL DEFAULT false,
    `matchedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `spotify_track_matches_spotifyTrackId_key`(`spotifyTrackId`),
    INDEX `spotify_track_matches_trackId_idx`(`trackId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_music_playlist_removals` (
    `userId` VARCHAR(191) NOT NULL,
    `spotifyTrackId` VARCHAR(22) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`userId`, `spotifyTrackId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `user_music_playlists` ADD CONSTRAINT `user_music_playlists_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_music_playlist_entries` ADD CONSTRAINT `user_music_playlist_entries_playlistId_fkey` FOREIGN KEY (`playlistId`) REFERENCES `user_music_playlists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `spotify_track_matches` ADD CONSTRAINT `spotify_track_matches_trackId_fkey` FOREIGN KEY (`trackId`) REFERENCES `music_tracks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_music_playlist_removals` ADD CONSTRAINT `user_music_playlist_removals_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
