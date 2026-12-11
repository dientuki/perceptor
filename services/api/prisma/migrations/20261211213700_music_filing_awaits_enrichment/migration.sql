-- AlterTable
ALTER TABLE `music_albums` ADD COLUMN `filingHoldSince` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `music_track_downloads` ADD COLUMN `filingHeldAt` DATETIME(3) NULL;
