-- Rift Social v3: threaded wall comments (TikTok-style 2-level replies)

ALTER TABLE wall_comments
    ADD COLUMN IF NOT EXISTS parent_id TEXT REFERENCES wall_comments(id) ON DELETE CASCADE;

ALTER TABLE wall_comments
    ADD COLUMN IF NOT EXISTS reply_to_id TEXT REFERENCES wall_comments(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_wall_comments_parent
    ON wall_comments (parent_id, created_at ASC);
