# Uranium Lavalink node

This folder defines the separate Lavalink v4 audio service used by the bot.

## Deployment

Deploy this folder as a Docker service on your hosting provider (for example Altare). It uses the included Dockerfile, listens on `SERVER_PORT` (default `10000`), and exposes a public HTTPS/WSS hostname.

Set these private variables on the Lavalink service:

- `LAVALINK_SERVER_PASSWORD`: create a long, random password.
- `SPOTIFY_CLIENT_ID`: optional Spotify developer application client ID.
- `SPOTIFY_CLIENT_SECRET`: optional matching Spotify developer application secret.
- `APPLE_MUSIC_API_TOKEN`: optional Apple Music API token.

Set the matching bot-service variables:

- `LAVALINK_HOST`: hostname only, for example `your-lavalink-host.example.com` (no scheme).
- `LAVALINK_PORT`: `443`.
- `LAVALINK_PASSWORD`: exactly the same value as `LAVALINK_SERVER_PASSWORD`.
- `LAVALINK_SECURE`: `true`.

Do not put secrets in GitHub, chat, or public logs.

## Sources

The node loads the official Lavalink YouTube source plugin and LavaSrc. YouTube and SoundCloud search are configured, while Spotify and Apple Music links are resolved through LavaSrc's supported source matching. This does not extract or bypass DRM-protected audio streams. Deezer is disabled by default because its integration can require account credentials; do not add personal account cookies to the bot.

The existing SomaFM/Radio Paradise radio player remains available independently.

## Hosting note

Lavalink is optional and disabled unless `LAVALINK_HOST` and `LAVALINK_PASSWORD` are configured on the bot service. The built-in radio player remains available without it. For reliable 24/7 playback, run the node on an always-on instance with enough memory.
