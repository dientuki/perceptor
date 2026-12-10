-- AlterTable
ALTER TABLE `user_music_albums` ADD COLUMN `autoAcquire` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `autoAcquireAt` DATETIME(3) NULL;
