-- AlterTable
ALTER TABLE `music_album_cleans` ADD COLUMN `switchAfter` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `switchTarget` JSON NULL,
    ADD COLUMN `switched` BOOLEAN NOT NULL DEFAULT false;
