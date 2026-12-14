# browser-profile-migrator

Windows CLI to migrate **cookies** (sessions), **bookmarks**, **history**, and optionally **open tabs** between Chromium browsers (Edge → Brave Nightly, Chrome, Brave, Vivaldi, Opera GX).

Cookies are transferred via the Chrome DevTools Protocol so App-Bound Encryption (`v20`) on Edge/Chrome is handled by the browser itself — no DPAPI key extraction.

## Requirements

- Windows
- [Bun](https://bun.sh) 1.5+
- Source browser installed; target profile already created once

## Install

```bash
bun install
```

### Compile Windows `.exe`

```bash
bun run compile
# → dist/profile-migrator.exe
```

## Usage

```bash
# List profiles
bun run src/index.ts detect

# Inspect a profile
bun run src/index.ts inspect edge
bun run src/index.ts inspect brave-nightly

# Backup target before writing (core files; add --full for extensions/IndexedDB)
bun run src/index.ts backup brave-nightly

# Dry run (counts only; cookies need source CDP)
bun run src/index.ts migrate edge brave-nightly --dry-run

# Full migrate (bookmarks + history + cookies)
# 1) Close Brave Nightly
# 2) Keep Edge open (or the tool will try to launch it with debugging)
bun run src/index.ts migrate edge brave-nightly

# Cookies + open tabs only (both browsers can be launched with CDP)
bun run src/index.ts migrate edge brave-nightly --no-bookmarks --no-history --tabs
```

### Flags

| Flag                             | Default   | Meaning                                  |
| -------------------------------- | --------- | ---------------------------------------- |
| `--dry-run`                      | off       | Do not write                             |
| `--cookies` / `--no-cookies`     | on        | CDP cookie transfer                      |
| `--bookmarks` / `--no-bookmarks` | on        | Merge into `Importiert aus …`            |
| `--history` / `--no-history`     | on        | Merge History SQLite                     |
| `--tabs` / `--no-tabs`           | off       | Re-open page URLs (Session_* SNSS + CDP) |
| `--profile`                      | `Default` | Profile for both sides                   |
| `--cookie-conflict`              | `replace` | `replace` or `skip`                      |

## How cookies work

1. Connect to Edge CDP (`DevToolsActivePort` or launch with `--remote-debugging-port`)
2. `Storage.getCookies` / `Network.getAllCookies` (includes HttpOnly)
3. `Storage.setCookies` / `Network.setCookie` on Brave Nightly
4. Brave encrypts values with its own key

A browser extension cannot do this: HttpOnly cookies are invisible to extensions.

## How tabs work

Edge/Chrome often keep only the active tab awake for CDP (`Target.getTargets` may return a single `page`). Open tabs are therefore read from `Sessions/Session_*` (SNSS), then opened in the target via `Target.createTarget`. Tab groups, pinned state, and form/scroll history are not restored.

## Safety

- Automatic target backup under `./backups/` before writes
- Cookie values are never printed
- Does not overwrite the whole Brave profile directory
- Does not decrypt App-Bound Encryption keys offline

## License

MIT
