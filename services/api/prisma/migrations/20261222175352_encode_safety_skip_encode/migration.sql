-- AlterTable
ALTER TABLE `movies` ADD COLUMN `skipEncode` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `shows` ADD COLUMN `skipEncode` BOOLEAN NOT NULL DEFAULT false;
