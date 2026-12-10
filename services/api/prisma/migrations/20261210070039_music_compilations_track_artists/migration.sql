-- AlterTable
ALTER TABLE `music_albums` ADD COLUMN `compilation` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `creditedArtistsBackfilledAt` DATETIME(3) NULL,
    ADD COLUMN `retagOwedAt` DATETIME(3) NULL,
    ADD COLUMN `retagOwedById` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `music_tracks` ADD COLUMN `creditedArtists` JSON NULL;
UPDATE `music_tracks` SET `creditedArtists` = '[]';
ALTER TABLE `music_tracks` MODIFY `creditedArtists` JSON NOT NULL;

-- CreateTable
CREATE TABLE `music_track_artists` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `trackId` INTEGER NOT NULL,
    `position` INTEGER NOT NULL,
    `name` VARCHAR(512) NOT NULL,
    `artistId` INTEGER NULL,

    INDEX `music_track_artists_artistId_idx`(`artistId`),
    UNIQUE INDEX `music_track_artists_trackId_position_key`(`trackId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `music_track_artists` ADD CONSTRAINT `music_track_artists_trackId_fkey` FOREIGN KEY (`trackId`) REFERENCES `music_tracks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_track_artists` ADD CONSTRAINT `music_track_artists_artistId_fkey` FOREIGN KEY (`artistId`) REFERENCES `music_artists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill
UPDATE `music_albums`
JOIN `music_artists` ON `music_artists`.`id` = `music_albums`.`artistId`
SET `music_albums`.`compilation` = true
WHERE `music_artists`.`mbid` = '89ad4ac3-39f7-470e-963a-56509c546377'
   OR (`music_artists`.`source` IN ('ITUNES', 'DISCOGS', 'SPOTIFY')
       AND BINARY `music_artists`.`name` IN ('Various Artists', 'Various'));
