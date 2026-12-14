import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { join, relative } from "node:path";
import { randomUUID } from "node:crypto";
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";

const BACKUP_ROOT = join(process.cwd(), "backups");

/** Core artifacts touched by v1 migrate (fast). */
const CORE_ARTIFACTS = [
  "Bookmarks",
  "Bookmarks.bak",
  "History",
  "History-journal",
  "Favicons",
  "Favicons-journal",
  "Network",
  "Preferences",
];

/** Full profile snapshot for the backup command. */
const FULL_ARTIFACTS = [
  ...CORE_ARTIFACTS,
  "Login Data",
  "Local Storage",
  "IndexedDB",
  "Session Storage",
  "Secure Preferences",
  "Extensions",
  "Extension State",
  "Local Extension Settings",
  "Web Data",
];

function stamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function walkFiles(root: string): string[] {
  if (!existsSync(root)) {
    return [];
  }
  const st = statSync(root);
  if (st.isFile()) {
    return [root];
  }
  const out: string[] = [];
  for (const name of readdirSync(root)) {
    out.push(...walkFiles(join(root, name)));
  }
  return out;
}

async function readFileBestEffort(
  abs: string,
): Promise<{ data: Buffer } | { skipped: true }> {
  try {
    return { data: Buffer.from(await Bun.file(abs).arrayBuffer()) };
  } catch {
    // Fall back to OS copy (sometimes works for SQLite while Bun open fails).
    const tmp = join(process.env.TEMP ?? "/tmp", `bpm-bak-${randomUUID()}`);
    try {
      copyFileSync(abs, tmp);
      const data = Buffer.from(await Bun.file(tmp).arrayBuffer());
      return { data };
    } catch {
      return { skipped: true };
    } finally {
      try {
        if (existsSync(tmp)) {
          unlinkSync(tmp);
        }
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Creates a gzipped custom archive (JSON header lines + file bytes).
 * Locked files (open browser DBs) are skipped with a warning, not a hard fail.
 */
export async function backupProfile(opts: {
  browserId: string;
  profileId: string;
  profilePath: string;
  /** default: full (CLI backup). migrate uses "core". */
  scope?: "full" | "core";
}): Promise<string> {
  mkdirSync(BACKUP_ROOT, { recursive: true });
  const scope = opts.scope ?? "full";
  const fileName = `${opts.browserId}-${opts.profileId.toLowerCase().replace(/\s+/g, "-")}-${stamp()}.bak.gz`;
  const outPath = join(BACKUP_ROOT, fileName);

  const artifacts = scope === "core" ? CORE_ARTIFACTS : FULL_ARTIFACTS;
  const files: string[] = [];
  for (const artifact of artifacts) {
    const p = join(opts.profilePath, artifact);
    files.push(...walkFiles(p));
  }

  const gzip = createGzip();
  const out = createWriteStream(outPath);
  const done = pipeline(gzip, out);

  const write = async (chunk: Buffer | string) => {
    if (!gzip.write(chunk)) {
      await new Promise<void>((resolve) => gzip.once("drain", resolve));
    }
  };

  let written = 0;
  let skipped = 0;

  await write(
    JSON.stringify({
      type: "manifest",
      browserId: opts.browserId,
      profileId: opts.profileId,
      profilePath: opts.profilePath,
      createdAt: new Date().toISOString(),
      fileCount: files.length,
    }) + "\n",
  );

  for (const abs of files) {
    const rel = relative(opts.profilePath, abs).replace(/\\/g, "/");
    const result = await readFileBestEffort(abs);
    if ("skipped" in result) {
      skipped += 1;
      await write(
        JSON.stringify({ type: "skipped", path: rel, reason: "locked" }) + "\n",
      );
      continue;
    }
    await write(
      JSON.stringify({
        type: "file",
        path: rel,
        size: result.data.byteLength,
      }) + "\n",
    );
    await write(result.data);
    await write("\n");
    written += 1;
  }

  await write(JSON.stringify({ type: "summary", written, skipped }) + "\n");

  gzip.end();
  await done;

  if (skipped > 0) {
    console.warn(
      `Backup note: skipped ${skipped} locked file(s) (browser may be running). Wrote ${written} file(s).`,
    );
  }

  return outPath;
}

export function backupRoot(): string {
  return BACKUP_ROOT;
}
