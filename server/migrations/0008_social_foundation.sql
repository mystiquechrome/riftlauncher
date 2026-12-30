-- Rift Social v3: follows, reposts/quotes, bookmarks, pinned posts, tags,
-- social notifications, hidden/blocked users, content reports, and auto-post source_kind

ALTER TABLE wall_posts
    ADD COLUMN IF NOT EXISTS repost_of_id TEXT REFERENCES wall_posts(id) ON DELETE SET NULL;

ALTER TABLE wall_posts
    ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE wall_posts
    ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE wall_posts
    ADD COLUMN IF NOT EXISTS source_kind TEXT;

CREATE INDEX IF NOT EXISTS idx_wall_posts_repost_of
    ON wall_posts (repost_of_id)
    WHERE repost_of_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_wall_posts_pinned_owner
    ON wall_posts (wall_owner_id)
    WHERE pinned = TRUE;

CREATE INDEX IF NOT EXISTS idx_wall_posts_tags_gin
    ON wall_posts USING GIN (tags);

CREATE TABLE IF NOT EXISTS user_follows (
    follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    following_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (follower_id, following_id),
    CHECK (follower_id <> following_id)
);

CREATE INDEX IF NOT EXISTS idx_user_follows_following
    ON user_follows (following_id);

CREATE TABLE IF NOT EXISTS post_bookmarks (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    post_id TEXT NOT NULL REFERENCES wall_posts(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, post_id)
);

CREATE INDEX IF NOT EXISTS idx_post_bookmarks_user_time
    ON post_bookmarks (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS social_notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (
        kind IN (
            'post_like',
            'comment',
            'comment_reply',
            'comment_like',
            'mention',
            'repost',
            'quote',
            'follow'
        )
    ),
    post_id TEXT REFERENCES wall_posts(id) ON DELETE CASCADE,
    comment_id TEXT REFERENCES wall_comments(id) ON DELETE CASCADE,
    excerpt TEXT,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_social_notifications_user_time
    ON social_notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_social_notifications_unread
    ON social_notifications (user_id)
    WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS user_hidden_authors (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, target_id),
    CHECK (user_id <> target_id)
);

CREATE TABLE IF NOT EXISTS user_blocks (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, target_id),
    CHECK (user_id <> target_id)
);

CREATE INDEX IF NOT EXISTS idx_user_blocks_target
    ON user_blocks (target_id);

CREATE TABLE IF NOT EXISTS content_reports (
    id TEXT PRIMARY KEY,
    reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment', 'player')),
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_content_reports_target
    ON content_reports (target_type, target_id);
