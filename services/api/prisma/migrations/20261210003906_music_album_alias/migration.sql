-- CreateTable
CREATE TABLE `music_album_aliases` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `source` ENUM('MUSICBRAINZ', 'DISCOGS', 'ITUNES', 'SPOTIFY') NOT NULL,
    `sourceId` VARCHAR(191) NOT NULL,
    `albumId` INTEGER NOT NULL,

    INDEX `music_album_aliases_albumId_idx`(`albumId`),
    UNIQUE INDEX `music_album_aliases_source_sourceId_key`(`source`, `sourceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `music_album_aliases` ADD CONSTRAINT `music_album_aliases_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

