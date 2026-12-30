-- Store resource packs and shader packs alongside mods for shared modpacks

ALTER TABLE shared_modpacks
    ADD COLUMN IF NOT EXISTS resourcepacks JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS shaderpacks JSONB NOT NULL DEFAULT '[]'::jsonb;
