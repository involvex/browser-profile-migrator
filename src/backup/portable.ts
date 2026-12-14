import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  unlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import type { CdpCookie, PortableTab } from "../types.ts";

const EXPORT_ROOT = join(process.cwd(), "exports");

function stamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

async function readFileBestEffort(
  abs: string,
): Promise<{ data: Buffer } | { skipped: true }> {
  try {
    return { data: Buffer.from(await Bun.file(abs).arrayBuffer()) };
  } catch {
    const tmp = join(process.env.TEMP ?? "/tmp", `bpm-exp-${randomUUID()}`);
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

export type PortableWriteInput = {
  sourceBrowser: string;
  sourceProfile: string;
  profilePath: string;
  outPath?: string;
  modules: {
    cookies: boolean;
    bookmarks: boolean;
    history: boolean;
    tabs: boolean;
  };
  cookies: CdpCookie[];
  tabs: PortableTab[];
  /** Relative profile paths → absolute source paths to embed (no Network/Cookies). */
  filePaths: { rel: string; abs: string }[];
};

/**
 * Write a portable-v1 archive (decrypted CDP cookies + optional files/tabs).
 * Does not embed encrypted Network/Cookies SQLite.
 */
export async function writePortableExport(
  opts: PortableWriteInput,
): Promise<string> {
  const outPath =
    opts.outPath ??
    join(
      EXPORT_ROOT,
      `${opts.sourceBrowser}-${opts.sourceProfile.toLowerCase().replace(/\s+/g, "-")}-${stamp()}.bpm.gz`,
    );

  mkdirSync(dirname(outPath), { recursive: true });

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
      kind: "portable-v1",
      formatVersion: 1,
      sourceBrowser: opts.sourceBrowser,
      browserId: opts.sourceBrowser,
      sourceProfile: opts.sourceProfile,
      profileId: opts.sourceProfile,
      profilePath: opts.profilePath,
      createdAt: new Date().toISOString(),
      modules: opts.modules,
    }) + "\n",
  );

  if (opts.modules.cookies) {
    await write(
      JSON.stringify({
        type: "cookies",
        count: opts.cookies.length,
        cookies: opts.cookies,
      }) + "\n",
    );
  }

  if (opts.modules.tabs) {
    await write(
      JSON.stringify({
        type: "tabs",
        count: opts.tabs.length,
        tabs: opts.tabs,
      }) + "\n",
    );
  }

  for (const { rel, abs } of opts.filePaths) {
    if (!existsSync(abs)) {
      skipped += 1;
      await write(
        JSON.stringify({ type: "skipped", path: rel, reason: "missing" }) +
          "\n",
      );
      continue;
    }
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

  await write(
    JSON.stringify({
      type: "summary",
      written,
      skipped,
      cookieCount: opts.modules.cookies ? opts.cookies.length : 0,
      tabCount: opts.modules.tabs ? opts.tabs.length : 0,
    }) + "\n",
  );

  gzip.end();
  await done;

  if (skipped > 0) {
    console.warn(
      `Export note: skipped ${skipped} file(s). Wrote ${written} file(s).`,
    );
  }

  return outPath;
}

export function exportRoot(): string {
  return EXPORT_ROOT;
}
