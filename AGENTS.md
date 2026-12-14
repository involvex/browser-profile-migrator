# AGENTS.md

## Commands

- `bun run src/index.ts detect` — list Chromium profiles under `%LOCALAPPDATA%`
- `bun run src/index.ts inspect <browser> [-p Default]` — cookie/history/extension counts
- `bun run src/index.ts backup <browser> [-p Default]` — write `./backups/*.bak.gz`
- `bun run src/index.ts migrate edge brave-nightly [--dry-run] [--tabs]`
- `bun run src/index.ts export <browser> [-o path] [--tabs]` — portable `./exports/*.bpm.gz` (plaintext CDP cookies)
- `bun run src/index.ts import <archive> <target>` — desktop import from `.bpm.gz`
- `bun run src/index.ts import <archive> --android [--cdp-endpoint http://127.0.0.1:9222] [--tabs]`
- `bun run typecheck` / `bun check` — TypeScript check
- `bun run prebuild` — fmt + typecheck + lint (runs before `build`)
- `bun run compile` — Windows exe under `dist/profile-migrator.exe`
- Cookies need CDP (browser open or launched with `--remote-debugging-port`)
- Tabs prefer `Sessions/Session_*` SNSS (sleeping Edge tabs miss CDP); CDP is fallback/merge
- Bookmarks/history need the **target** browser closed
- Android: user runs `adb forward tcp:9222 localabstract:chrome_devtools_remote` first

## Layout

- `src/cli.ts` — Commander commands
- `src/browser/` — registry, detect, process, profiles
- `src/cdp/` — WebSocket CDP client, cookies, tabs
- `src/migrators/` — cookies, bookmarks, history, tabs
- `src/backup/` — profile backup + portable-v1 read/write
- `src/export/run.ts` / `src/import/run.ts` — portable archive orchestration
- `src/migrate/run.ts` — live browser-to-browser migrate
- `Plan.md` — original product plan (cookie DPAPI path is outdated; CDP is used)

## Conventions

- Bun + TypeScript, `bun:sqlite` (not better-sqlite3)
- Never log cookie/password values
- Browser ids: `edge`, `chrome`, `brave`, `brave-nightly`, `vivaldi`, `opera-gx`
- Do not overwrite entire `User Data\Default`; merge only
- Treat `exports/*.bpm.gz` as secrets (plaintext cookies)

## Gotchas

- Edge/Chrome cookies are App-Bound (`v20` / `APPB`); offline DPAPI decrypt fails — use CDP
- Brave Nightly may still use classic DPAPI `encrypted_key` only
- `brave` process name is shared by Stable and Nightly — path checks distinguish them
- SQLite profile DBs lock while the browser is running; copy to temp for reads
- Combined migrate: files first (target closed), then launch target for CDP cookies/tabs
- Android history/bookmarks file merge needs root — not supported; cookies/tabs via CDP only
- Only one Chromium app on Android owns `chrome_devtools_remote` at a time

## Current work

- v0.2.0: detect / inspect / backup / migrate / export / import (desktop + Android cookies); npm-ready package

## Learned preferences

- Prefer CDP for cookies over decrypting App-Bound Encryption keys
- Open tabs are optional (`--tabs`), not default

## Learned workspace facts

- Edge Local State has `app_bound_encrypted_key` and `aster_app_bound_encrypted_key`
- Chrome cookies on this machine were 100% `v20` when inspected
- Workspace: `D:\repos\browser-profile-migrator`
