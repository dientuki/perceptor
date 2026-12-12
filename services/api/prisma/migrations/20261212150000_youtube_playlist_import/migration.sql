-- AlterTable
ALTER TABLE `music_album_cleans` ADD COLUMN `discReplaceReadId` INTEGER NULL;

-- AlterTable
ALTER TABLE `music_tracks` ADD COLUMN `youtubeFromPlaylist` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `user_music_playlist_entries` ADD COLUMN `youtubeVideoId` VARCHAR(16) NULL,
    MODIFY `spotifyTrackId` VARCHAR(22) NULL;

-- AlterTable
ALTER TABLE `user_music_playlists` ADD COLUMN `source` ENUM('SPOTIFY', 'YOUTUBE') NOT NULL DEFAULT 'SPOTIFY',
    ADD COLUMN `youtubePlaylistId` VARCHAR(64) NULL,
    MODIFY `spotifyId` VARCHAR(22) NULL;

-- CreateTable
CREATE TABLE `youtube_video_matches` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `youtubeVideoId` VARCHAR(16) NOT NULL,
    `trackId` INTEGER NOT NULL,
    `chosenByUser` BOOLEAN NOT NULL DEFAULT false,
    `matchedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `youtube_video_matches_youtubeVideoId_key`(`youtubeVideoId`),
    INDEX `youtube_video_matches_trackId_idx`(`trackId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_music_playlist_youtube_removals` (
    `userId` VARCHAR(191) NOT NULL,
    `youtubeVideoId` VARCHAR(16) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`userId`, `youtubeVideoId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `youtube_playlist_reads` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` VARCHAR(191) NOT NULL,
    `youtubeReference` VARCHAR(64) NOT NULL,
    `kind` ENUM('PLAYLIST', 'ALBUM', 'DISC') NOT NULL,
    `playlistId` INTEGER NULL,
    `state` ENUM('READING', 'DONE', 'FAILED') NOT NULL DEFAULT 'READING',
    `errorKey` VARCHAR(100) NULL,
    `errorParams` JSON NULL,
    `albumId` INTEGER NULL,
    `discNumber` INTEGER NULL,
    `replacedCount` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `youtube_playlist_reads_userId_idx`(`userId`),
    INDEX `youtube_playlist_reads_playlistId_idx`(`playlistId`),
    INDEX `youtube_playlist_reads_albumId_discNumber_idx`(`albumId`, `discNumber`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `music_album_cleans_discReplaceReadId_idx` ON `music_album_cleans`(`discReplaceReadId`);

-- CreateIndex
CREATE INDEX `user_music_playlist_entries_youtubeVideoId_idx` ON `user_music_playlist_entries`(`youtubeVideoId`);

-- CreateIndex
CREATE UNIQUE INDEX `user_music_playlists_userId_youtubePlaylistId_key` ON `user_music_playlists`(`userId`, `youtubePlaylistId`);

-- AddForeignKey
ALTER TABLE `music_album_cleans` ADD CONSTRAINT `music_album_cleans_discReplaceReadId_fkey` FOREIGN KEY (`discReplaceReadId`) REFERENCES `youtube_playlist_reads`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `youtube_video_matches` ADD CONSTRAINT `youtube_video_matches_trackId_fkey` FOREIGN KEY (`trackId`) REFERENCES `music_tracks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_music_playlist_youtube_removals` ADD CONSTRAINT `user_music_playlist_youtube_removals_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `youtube_playlist_reads` ADD CONSTRAINT `youtube_playlist_reads_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `youtube_playlist_reads` ADD CONSTRAINT `youtube_playlist_reads_playlistId_fkey` FOREIGN KEY (`playlistId`) REFERENCES `user_music_playlists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `youtube_playlist_reads` ADD CONSTRAINT `youtube_playlist_reads_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

