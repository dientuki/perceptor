-- AlterTable
ALTER TABLE `media_sources` ADD COLUMN `autoAdded` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `awaitingFileSelection` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `scanOrphanCount` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `scanStartedAt` DATETIME(3) NULL,
    ADD COLUMN `unmatchedFiles` JSON NULL;

-- AlterTable
ALTER TABLE `music_albums` ADD COLUMN `torrentFallbackAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `music_track_downloads` ADD COLUMN `matchOnly` BOOLEAN NOT NULL DEFAULT false;
