# browser-profile-migrator

Windows CLI to migrate **cookies** (sessions), **bookmarks**, **history**, and optionally **open tabs** between Chromium browsers (Edge → Brave Nightly, Chrome, Brave, Vivaldi, Opera GX).

Also supports **export / import** of a portable `.bpm.gz` archive (plaintext CDP cookies) for desktop-to-desktop transfer, and **Android cookie import** via `adb forward` + CDP (no root).

Cookies are transferred via the Chrome DevTools Protocol so App-Bound Encryption (`v20`) on Edge/Chrome is handled by the browser itself — no DPAPI key extraction.

## Requirements

- Windows (export / desktop import / migrate)
- [Bun](https://bun.sh) 1.5+
- Source browser installed; target profile already created once
- Android import: USB or wireless debugging + `adb`

## Install

```bash
bun install
```

### From npm (requires [Bun](https://bun.sh))

```bash
bun add -g browser-profile-migrator
profile-migrator detect
```

Or without a global install:

```bash
bunx browser-profile-migrator detect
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

# Portable export (treat .bpm.gz as a secret — plaintext cookies)
bun run src/index.ts export edge --tabs
# → ./exports/edge-default-….bpm.gz

# Desktop import from archive
bun run src/index.ts import ./exports/edge-default-….bpm.gz brave-nightly --dry-run
bun run src/index.ts import ./exports/edge-default-….bpm.gz brave-nightly

# Android: forward DevTools, then import cookies (optional --tabs)
adb forward tcp:9222 localabstract:chrome_devtools_remote
bun run src/index.ts import ./exports/edge-default-….bpm.gz --android --tabs
```

### Flags

| Flag                             | Default    | Meaning                                  |
| -------------------------------- | ---------- | ---------------------------------------- |
| `--dry-run`                      | off        | Do not write                             |
| `--cookies` / `--no-cookies`     | on         | CDP cookie transfer                      |
| `--bookmarks` / `--no-bookmarks` | on         | Merge into `Importiert aus …`            |
| `--history` / `--no-history`     | on         | Merge History SQLite                     |
| `--tabs` / `--no-tabs`           | off        | Re-open page URLs (Session_* SNSS + CDP) |
| `--profile`                      | `Default`  | Profile for both sides                   |
| `--cookie-conflict`              | `replace`  | `replace` or `skip`                      |
| `--android`                      | off        | Import via adb-forwarded CDP only        |
| `--cdp-endpoint`                 | `:9222`    | DevTools HTTP base for `--android`       |
| `-o, --out`                      | `exports/` | Output path for `export`                 |

## How cookies work

1. Connect to Edge CDP (`DevToolsActivePort` or launch with `--remote-debugging-port`)
2. `Storage.getCookies` / `Network.getAllCookies` (includes HttpOnly)
3. `Storage.setCookies` / `Network.setCookie` on Brave Nightly
4. Brave encrypts values with its own key

A browser extension cannot do this: HttpOnly cookies are invisible to extensions.

## How tabs work

Edge/Chrome often keep only the active tab awake for CDP (`Target.getTargets` may return a single `page`). Open tabs are therefore read from `Sessions/Session_*` (SNSS), then opened in the target via `Target.createTarget`. Tab groups, pinned state, and form/scroll history are not restored.

## Export / import

`export` builds a **portable-v1** `.bpm.gz` (same gzip JSON+bytes stream as backups) with:

- Decrypted cookies from CDP (not encrypted `Network/Cookies` SQLite)
- Optional Bookmarks + History/Favicons for desktop import
- Optional tab URL list

`import <archive> <target>` merges files (target closed) then applies cookies/tabs via CDP.

`import <archive> --android` only applies cookies (and optional tabs) to the browser behind `--cdp-endpoint`. Open Chrome or Brave on the phone first; only one Chromium app owns `chrome_devtools_remote` at a time.

Android **cannot** import history/bookmarks into the app profile without root. Chrome Android also cannot import Netscape bookmark HTML natively.

## Safety

- Automatic target backup under `./backups/` before desktop writes
- Cookie values are never printed
- `./exports/` may contain **plaintext session cookies** — keep private, do not commit
- Does not overwrite the whole Brave profile directory
- Does not decrypt App-Bound Encryption keys offline

## License

MIT
