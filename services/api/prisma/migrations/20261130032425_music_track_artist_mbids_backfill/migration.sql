-- Spec 128, Migrations 1: rows that existed before music_library_filing received '' for the new JSON column.
UPDATE `music_tracks` SET `artistMbids` = '[]' WHERE `artistMbids` = '' OR `artistMbids` IS NULL;
