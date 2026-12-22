-- NULL keeps existing posts in the automatic layout.
ALTER TABLE wall_posts ADD COLUMN wall_position JSONB;
