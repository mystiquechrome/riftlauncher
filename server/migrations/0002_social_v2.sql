-- Rift Social v2: guest wall posts, video media (up to 100 MB), comment likes

ALTER TABLE wall_posts
    ADD COLUMN IF NOT EXISTS wall_owner_id TEXT REFERENCES users(id) ON DELETE CASCADE;

UPDATE wall_posts
SET wall_owner_id = author_id
WHERE wall_owner_id IS NULL;

ALTER TABLE wall_posts
    ADD COLUMN IF NOT EXISTS videos JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_wall_posts_owner
    ON wall_posts (wall_owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS wall_comment_likes (
    comment_id TEXT NOT NULL REFERENCES wall_comments(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (comment_id, user_id)
);

ALTER TABLE direct_messages
    ADD COLUMN IF NOT EXISTS video_url TEXT;

ALTER TABLE direct_messages
    ADD COLUMN IF NOT EXISTS video_meta JSONB;
