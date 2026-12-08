-- Spec 144, REQ-15
UPDATE `music_genres` SET `name` = CONCAT(UPPER(LEFT(`name`, 1)), SUBSTRING(`name`, 2));
