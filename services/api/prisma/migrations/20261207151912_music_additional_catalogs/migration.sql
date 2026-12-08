-- AlterTable
ALTER TABLE `music_artists` ADD COLUMN `catalogLinksCheckedAt` DATETIME(3) NULL,
    ADD COLUMN `source` ENUM('MUSICBRAINZ', 'DISCOGS', 'ITUNES') NOT NULL DEFAULT 'MUSICBRAINZ',
    MODIFY `mbid` VARCHAR(36) NULL;

-- CreateTable
CREATE TABLE `music_artist_catalog_links` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `artistId` INTEGER NOT NULL,
    `source` ENUM('MUSICBRAINZ', 'DISCOGS', 'ITUNES') NOT NULL,
    `sourceId` VARCHAR(191) NOT NULL,
    `sourceUrl` VARCHAR(1000) NULL,
    `linkedBy` ENUM('REGISTRATION', 'URL_RELATION', 'DISCOGRAPHY_OVERLAP') NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `music_artist_catalog_links_source_sourceId_key`(`source`, `sourceId`),
    UNIQUE INDEX `music_artist_catalog_links_artistId_source_key`(`artistId`, `source`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `music_artist_catalog_links` ADD CONSTRAINT `music_artist_catalog_links_artistId_fkey` FOREIGN KEY (`artistId`) REFERENCES `music_artists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE `music_albums` ADD COLUMN `coverOriginalUrl` VARCHAR(1000) NULL,
    ADD COLUMN `enrichedFrom` JSON NULL,
    ADD COLUMN `enrichmentCheckedAt` DATETIME(3) NULL,
    ADD COLUMN `source` ENUM('MUSICBRAINZ', 'DISCOGS', 'ITUNES') NOT NULL DEFAULT 'MUSICBRAINZ',
    ADD COLUMN `sourceId` VARCHAR(191) NULL,
    ADD COLUMN `sourceUrl` VARCHAR(1000) NULL,
    MODIFY `mbid` VARCHAR(36) NULL,
    MODIFY `editionMbid` VARCHAR(36) NULL;

-- AlterTable
ALTER TABLE `music_tracks` MODIFY `recordingMbid` VARCHAR(36) NULL;

UPDATE `music_albums`
SET `sourceId` = `mbid`,
    `sourceUrl` = CONCAT('https://musicbrainz.org/release-group/', `mbid`),
    `enrichedFrom` = '[]',
    `updatedAt` = `updatedAt`;

INSERT INTO `music_artist_catalog_links` (`artistId`, `source`, `sourceId`, `sourceUrl`, `linkedBy`, `createdAt`)
SELECT `id`, 'MUSICBRAINZ', `mbid`, CONCAT('https://musicbrainz.org/artist/', `mbid`), 'REGISTRATION', `createdAt`
FROM `music_artists`;

-- AlterTable
ALTER TABLE `music_albums` MODIFY `enrichedFrom` JSON NOT NULL,
    MODIFY `sourceId` VARCHAR(191) NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX `music_albums_source_sourceId_key` ON `music_albums`(`source`, `sourceId`);
