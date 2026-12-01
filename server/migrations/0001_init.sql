-- Rift Backend initial schema
-- Users, friendships, direct messages, shared modpacks, wall posts, accessories (Companion), launcher releases

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    uuid TEXT NOT NULL UNIQUE,
    bio TEXT NOT NULL DEFAULT '',
    accent_color TEXT NOT NULL DEFAULT '#cfe391',
    skin_head_data TEXT NOT NULL DEFAULT '',
    custom_avatar_data TEXT,
    avatar_kind TEXT NOT NULL DEFAULT 'skin',
    avatar_preset_id TEXT,
    avatar_color TEXT,
    banner_data TEXT,
    banner_preset TEXT NOT NULL DEFAULT 'pine',
    preferred_presence TEXT NOT NULL DEFAULT 'online',
    allow_messages_from TEXT NOT NULL DEFAULT 'friends',
    playtime_hours DOUBLE PRECISION NOT NULL DEFAULT 0,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users (LOWER(username));

CREATE TABLE IF NOT EXISTS friendships (
    requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    addressee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (requester_id, addressee_id),
    CHECK (requester_id <> addressee_id)
);

CREATE INDEX IF NOT EXISTS idx_friendships_addressee ON friendships (addressee_id, status);

CREATE TABLE IF NOT EXISTS user_peer_prefs (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    peer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
    is_muted BOOLEAN NOT NULL DEFAULT FALSE,
    pinned_message_id TEXT,
    PRIMARY KEY (user_id, peer_id)
);

CREATE TABLE IF NOT EXISTS shared_modpacks (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    local_instance_id TEXT,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    mc_version TEXT NOT NULL,
    loader TEXT NOT NULL,
    loader_version TEXT,
    icon_accent TEXT NOT NULL DEFAULT '#46c97f',
    icon_data TEXT,
    revision TEXT NOT NULL DEFAULT '1.0',
    changelog TEXT NOT NULL DEFAULT '',
    visibility TEXT NOT NULL DEFAULT 'friends' CHECK (visibility IN ('private', 'selected', 'friends', 'public')),
    allowed_friend_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    mod_count INTEGER NOT NULL DEFAULT 0,
    mods JSONB NOT NULL DEFAULT '[]'::jsonb,
    mrpack_url TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shared_modpacks_owner ON shared_modpacks (owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS pack_likes (
    pack_id TEXT NOT NULL REFERENCES shared_modpacks(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (pack_id, user_id)
);

CREATE TABLE IF NOT EXISTS wall_posts (
    id TEXT PRIMARY KEY,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL DEFAULT '',
    images JSONB NOT NULL DEFAULT '[]'::jsonb,
    attached_pack_id TEXT REFERENCES shared_modpacks(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wall_posts_author ON wall_posts (author_id, created_at DESC);

CREATE TABLE IF NOT EXISTS wall_post_likes (
    post_id TEXT NOT NULL REFERENCES wall_posts(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS wall_comments (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL REFERENCES wall_posts(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wall_comments_post ON wall_comments (post_id, created_at ASC);

CREATE TABLE IF NOT EXISTS direct_messages (
    id TEXT PRIMARY KEY,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL DEFAULT '',
    read_at TIMESTAMPTZ,
    edited BOOLEAN NOT NULL DEFAULT FALSE,
    reply_to_id TEXT,
    shared_pack_id TEXT,
    shared_post_id TEXT,
    image_data TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dm_pair_time ON direct_messages (
    LEAST(sender_id, recipient_id),
    GREATEST(sender_id, recipient_id),
    created_at ASC
);

CREATE INDEX IF NOT EXISTS idx_dm_recipient_unread ON direct_messages (recipient_id) WHERE read_at IS NULL;

-- Rift Companion: Blockbench accessories catalog & per-player equipped cosmetics
CREATE TABLE IF NOT EXISTS accessories (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    slot TEXT NOT NULL CHECK (slot IN ('hat', 'back', 'wings', 'cape', 'pet', 'shoulder', 'aura', 'other')),
    model_url TEXT NOT NULL,
    texture_url TEXT NOT NULL,
    preview_url TEXT,
    sha256 TEXT NOT NULL DEFAULT '',
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_equipped_accessories (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slot TEXT NOT NULL,
    accessory_id TEXT NOT NULL REFERENCES accessories(id) ON DELETE CASCADE,
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, slot)
);

CREATE INDEX IF NOT EXISTS idx_equipped_user ON user_equipped_accessories (user_id);

-- Launcher releases & Tauri v2 auto-updater metadata
CREATE TABLE IF NOT EXISTS launcher_releases (
    version TEXT PRIMARY KEY,
    notes TEXT NOT NULL DEFAULT '',
    pub_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_latest BOOLEAN NOT NULL DEFAULT FALSE,
    platforms JSONB NOT NULL DEFAULT '{}'::jsonb,
    downloads JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- Seed initial 0.1.0 release entry so website & launcher have a valid baseline
INSERT INTO launcher_releases (version, notes, is_latest, platforms, downloads)
VALUES (
    '0.1.0',
    'Initial Rift Launcher release',
    TRUE,
    '{}'::jsonb,
    '{}'::jsonb
)
ON CONFLICT (version) DO NOTHING;
