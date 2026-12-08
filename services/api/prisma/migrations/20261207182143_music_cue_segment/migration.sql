-- AlterTable
ALTER TABLE `music_track_downloads` ADD COLUMN `cueEndFrame` INTEGER NULL,
    ADD COLUMN `cueStartFrame` INTEGER NULL,
    ADD COLUMN `cueTrackNumber` INTEGER NULL;
