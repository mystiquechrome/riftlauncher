-- Rift Social v4: message reactions, forwarded messages, edited wall posts

ALTER TABLE direct_messages
    ADD COLUMN IF NOT EXISTS forwarded_from_username TEXT;

CREATE TABLE IF NOT EXISTS message_reactions (
    message_id TEXT NOT NULL REFERENCES direct_messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, user_id, emoji)
);

CREATE INDEX IF NOT EXISTS idx_message_reactions_msg
    ON message_reactions (message_id, created_at ASC);

ALTER TABLE wall_posts
    ADD COLUMN IF NOT EXISTS edited BOOLEAN NOT NULL DEFAULT FALSE;
