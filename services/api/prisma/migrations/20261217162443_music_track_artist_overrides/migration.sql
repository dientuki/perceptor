-- CreateTable
CREATE TABLE `music_track_artist_overrides` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `trackId` INTEGER NOT NULL,
    `position` INTEGER NOT NULL,
    `artistId` INTEGER NULL,
    `name` VARCHAR(512) NULL,

    INDEX `music_track_artist_overrides_artistId_idx`(`artistId`),
    UNIQUE INDEX `music_track_artist_overrides_trackId_position_key`(`trackId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `music_track_artist_overrides` ADD CONSTRAINT `music_track_artist_overrides_trackId_fkey` FOREIGN KEY (`trackId`) REFERENCES `music_tracks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_track_artist_overrides` ADD CONSTRAINT `music_track_artist_overrides_artistId_fkey` FOREIGN KEY (`artistId`) REFERENCES `music_artists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
