-- AlterTable
ALTER TABLE `music_album_retags` ADD COLUMN `renameKind` ENUM('TITLE', 'COMPILATION') NOT NULL DEFAULT 'TITLE',
    ADD COLUMN `renameToCompilation` BOOLEAN NULL;
