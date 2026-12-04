-- AlterTable
ALTER TABLE `music_track_downloads` ADD COLUMN `downloadedAt` DATETIME(3) NULL,
    ADD COLUMN `sourceBitDepth` INTEGER NULL,
    ADD COLUMN `sourceBitrateKbps` INTEGER NULL,
    ADD COLUMN `sourceBitrateMode` VARCHAR(8) NULL,
    ADD COLUMN `sourceCodec` VARCHAR(64) NULL,
    ADD COLUMN `sourcePath` VARCHAR(1000) NULL,
    ADD COLUMN `sourceSampleRateHz` INTEGER NULL;
