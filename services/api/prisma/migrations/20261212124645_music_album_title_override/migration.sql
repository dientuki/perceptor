-- AlterTable
ALTER TABLE `music_album_retags` ADD COLUMN `renameFromFolder` VARCHAR(1000) NULL,
    ADD COLUMN `renameFromTitle` VARCHAR(512) NULL,
    ADD COLUMN `renameOutcome` ENUM('RENAMED', 'UNCHANGED', 'FAILED') NULL,
    ADD COLUMN `renameReasonKey` VARCHAR(100) NULL,
    ADD COLUMN `renameToFolder` VARCHAR(1000) NULL,
    ADD COLUMN `renameToTitle` VARCHAR(512) NULL;

-- AlterTable
ALTER TABLE `music_albums` ADD COLUMN `titleOverride` VARCHAR(512) NULL;
