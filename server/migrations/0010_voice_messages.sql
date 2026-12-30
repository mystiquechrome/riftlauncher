ALTER TABLE direct_messages
    ADD COLUMN IF NOT EXISTS voice_url TEXT,
    ADD COLUMN IF NOT EXISTS voice_meta JSONB;
