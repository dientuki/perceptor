-- AlterTable
ALTER TABLE `music_albums` ADD COLUMN `editionSourceId` VARCHAR(191) NULL,
    MODIFY `source` ENUM('MUSICBRAINZ', 'DISCOGS', 'ITUNES', 'SPOTIFY') NOT NULL DEFAULT 'MUSICBRAINZ';

-- AlterTable
ALTER TABLE `music_artist_catalog_links` MODIFY `source` ENUM('MUSICBRAINZ', 'DISCOGS', 'ITUNES', 'SPOTIFY') NOT NULL;

-- AlterTable
ALTER TABLE `music_artists` MODIFY `source` ENUM('MUSICBRAINZ', 'DISCOGS', 'ITUNES', 'SPOTIFY') NOT NULL DEFAULT 'MUSICBRAINZ';

-- AlterTable
ALTER TABLE `music_tracks` ADD COLUMN `sourceTrackId` VARCHAR(64) NULL;

-- CreateTable
CREATE TABLE `music_album_editions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `albumId` INTEGER NOT NULL,
    `source` ENUM('MUSICBRAINZ', 'DISCOGS', 'ITUNES', 'SPOTIFY') NOT NULL,
    `sourceId` VARCHAR(191) NOT NULL,
    `storefront` CHAR(2) NULL,
    `title` VARCHAR(512) NOT NULL,
    `releaseDate` VARCHAR(10) NULL,
    `trackCount` INTEGER NOT NULL,

    INDEX `music_album_editions_albumId_idx`(`albumId`),
    UNIQUE INDEX `music_album_editions_source_sourceId_key`(`source`, `sourceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `music_album_editions` ADD CONSTRAINT `music_album_editions_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
