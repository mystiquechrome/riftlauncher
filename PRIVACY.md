# Privacy Policy

Rift is a local desktop launcher for Minecraft: Java Edition. We do not operate telemetry servers, analytics trackers, or intermediary authentication servers.

## Microsoft Authentication & Credentials

- Rift signs you in directly against Microsoft, Xbox Live, and Minecraft Services APIs using official OAuth 2.0 public client flows (Authorization Code with PKCE `S256` via a local loopback callback `http://localhost:{port}`, or Device Code Flow).
- Requested OAuth scopes are limited to `XboxLive.signin` and `offline_access`.
- Your Microsoft account password is never seen or handled by Rift.
- Refresh tokens and Minecraft session tokens are stored strictly on your device in the operating system's credential store (macOS Keychain, Windows Credential Manager, or Linux Secret Service). If the OS credential store is unavailable, tokens fall back to the local Rift SQLite database on your machine.
- Tokens are only transmitted directly to Microsoft and Mojang endpoints to refresh sessions, verify Minecraft ownership, launch the game, and manage skins/capes.

## External Services Contacted

Depending on the actions you perform in the launcher, Rift connects directly from your device to:

- **Microsoft / Xbox Live / Mojang (`login.microsoftonline.com`, `user.auth.xboxlive.com`, `xsts.auth.xboxlive.com`, `api.minecraftservices.com`, `piston-meta.mojang.com`, `resources.download.minecraft.net`, `libraries.minecraft.net`)** — authentication, profile/skin management, and downloading Minecraft game files.
- **Mod loader services (Fabric, Quilt, Forge, NeoForge)** — fetching loader metadata and libraries when creating or repairing modded instances.
- **Modrinth (`api.modrinth.com`, `cdn.modrinth.com`)** — browsing, installing, and updating mods, modpacks, resource packs, and shaders.
- **Eclipse Adoptium (`api.adoptium.net`)** — downloading managed Java runtimes (Temurin JRE) when requested.
- **GitHub Releases (`api.github.com`)** — checking for launcher updates when configured.

## Local Data

All instances, worlds, screenshots, logs, settings, and account metadata remain stored locally in Rift's data directory on your computer. Removing an account deletes its stored credentials from the OS credential store and local database.
