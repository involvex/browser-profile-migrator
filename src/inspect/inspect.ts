import { copyFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import type { DetectedBrowser } from "../types.ts";
import { resolveProfilePath } from "../browser/profiles.ts";
import { cleanupFiles, tempPath } from "../utils/temp.ts";

function safeCountSqlite(
  dbPath: string,
  sql: string,
): number | null {
  if (!existsSync(dbPath)) {
    return null;
  }
  const tmp = tempPath("bpm-inspect");
  try {
    copyFileSync(dbPath, tmp);
    for (const suffix of ["-wal", "-shm"]) {
      if (existsSync(dbPath + suffix)) {
        try {
          copyFileSync(dbPath + suffix, tmp + suffix);
        } catch {
          // ignore
        }
      }
    }
    const db = new Database(tmp, { readonly: true });
    const row = db.query(sql).get() as { c: number } | null;
    db.close();
    return row?.c ?? 0;
  } catch {
    return null;
  } finally {
    cleanupFiles(tmp, tmp + "-wal", tmp + "-shm");
  }
}

function dirCount(path: string): number | null {
  if (!existsSync(path)) {
    return null;
  }
  try {
    return readdirSync(path).length;
  } catch {
    return null;
  }
}

function formatBytes(n: number): string {
  if (n < 1024) {
    return `${n} B`;
  }
  if (n < 1024 * 1024) {
    return `${(n / 1024).toFixed(1)} KB`;
  }
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function inspectProfile(
  browser: DetectedBrowser,
  profileId: string,
): string {
  const profilePath = resolveProfilePath(browser.userDataDir, profileId);
  const lines: string[] = [];

  lines.push(`${browser.displayName} / ${profileId}`);
  lines.push(`Path: ${profilePath}`);
  lines.push(`Running: ${browser.running ? "yes" : "no"}`);
  lines.push("");

  const cookiesPath = existsSync(join(profilePath, "Network", "Cookies"))
    ? join(profilePath, "Network", "Cookies")
    : join(profilePath, "Cookies");
  const cookieCount = safeCountSqlite(
    cookiesPath,
    "SELECT COUNT(*) as c FROM cookies",
  );
  lines.push(
    `Cookies: ${cookieCount == null ? "(locked or missing)" : cookieCount}`,
  );

  const historyCount = safeCountSqlite(
    join(profilePath, "History"),
    "SELECT COUNT(*) as c FROM urls",
  );
  const visitCount = safeCountSqlite(
    join(profilePath, "History"),
    "SELECT COUNT(*) as c FROM visits",
  );
  lines.push(
    `History urls: ${historyCount == null ? "(locked or missing)" : historyCount}`,
  );
  lines.push(
    `History visits: ${visitCount == null ? "(locked or missing)" : visitCount}`,
  );

  const loginCount = safeCountSqlite(
    join(profilePath, "Login Data"),
    "SELECT COUNT(*) as c FROM logins",
  );
  lines.push(
    `Saved logins: ${loginCount == null ? "(locked or missing)" : loginCount}`,
  );

  const bookmarksPath = join(profilePath, "Bookmarks");
  if (existsSync(bookmarksPath)) {
    lines.push(`Bookmarks file: ${formatBytes(statSync(bookmarksPath).size)}`);
  } else {
    lines.push("Bookmarks file: missing");
  }

  lines.push(
    `Extensions: ${dirCount(join(profilePath, "Extensions")) ?? "missing"}`,
  );
  lines.push(
    `Local Storage entries: ${dirCount(join(profilePath, "Local Storage", "leveldb")) ?? "missing"}`,
  );
  lines.push(
    `IndexedDB dbs: ${dirCount(join(profilePath, "IndexedDB")) ?? "missing"}`,
  );
  lines.push(
    `Session Storage: ${existsSync(join(profilePath, "Session Storage")) ? "present" : "missing"}`,
  );

  return lines.join("\n");
}
