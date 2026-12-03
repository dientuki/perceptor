-- AlterTable
ALTER TABLE `music_album_genres` ADD COLUMN `votes` INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `music_albums` ADD COLUMN `libraryFolder` VARCHAR(1000) NULL,
    ADD COLUMN `metadataBackfilledAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `music_artist_genres` ADD COLUMN `votes` INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `music_track_downloads` ADD COLUMN `fileOrphanCount` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `fileStartedAt` DATETIME(3) NULL,
    ADD COLUMN `filedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `music_tracks` ADD COLUMN `artistCredit` VARCHAR(1024) NULL,
    ADD COLUMN `artistMbids` JSON NOT NULL,
    ADD COLUMN `filePath` VARCHAR(1000) NULL;
