import { createReadStream } from "node:fs";
import { createGunzip } from "node:zlib";
import type { CdpCookie, PortableTab } from "../types.ts";

export type PortableManifest = {
  type: "manifest";
  kind?: string;
  formatVersion?: number;
  browserId?: string;
  sourceBrowser?: string;
  profileId?: string;
  sourceProfile?: string;
  profilePath?: string;
  createdAt?: string;
  modules?: {
    cookies?: boolean;
    bookmarks?: boolean;
    history?: boolean;
    tabs?: boolean;
  };
  fileCount?: number;
};

export type PortableArchive = {
  manifest: PortableManifest;
  cookies: CdpCookie[];
  tabs: PortableTab[];
  files: Map<string, Buffer>;
  skipped: string[];
};

/**
 * Parse a gzipped backup/portable archive (JSON header lines + optional raw bytes).
 */
export async function readPortableArchive(
  archivePath: string,
): Promise<PortableArchive> {
  const gunzip = createGunzip();
  const input = createReadStream(archivePath);
  input.pipe(gunzip);

  let buffer = Buffer.alloc(0);
  let manifest: PortableManifest | null = null;
  const cookies: CdpCookie[] = [];
  const tabs: PortableTab[] = [];
  const files = new Map<string, Buffer>();
  const skipped: string[] = [];

  let pendingFile: { path: string; size: number } | null = null;

  const consume = (): void => {
    while (true) {
      if (pendingFile) {
        const need = pendingFile.size + 1; // raw bytes + trailing \n
        if (buffer.byteLength < need) {
          return;
        }
        const data = buffer.subarray(0, pendingFile.size);
        files.set(pendingFile.path, Buffer.from(data));
        buffer = buffer.subarray(need);
        pendingFile = null;
        continue;
      }

      const nl = buffer.indexOf(0x0a);
      if (nl < 0) {
        return;
      }
      const line = buffer.subarray(0, nl).toString("utf8");
      buffer = buffer.subarray(nl + 1);
      if (!line.trim()) {
        continue;
      }

      let header: { type?: string } & Record<string, unknown>;
      try {
        header = JSON.parse(line) as { type?: string } & Record<
          string,
          unknown
        >;
      } catch (err) {
        throw new Error(
          `Invalid archive header line: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      switch (header.type) {
        case "manifest":
          manifest = header as PortableManifest;
          break;
        case "cookies": {
          const list = header.cookies;
          if (Array.isArray(list)) {
            cookies.push(...(list as CdpCookie[]));
          }
          break;
        }
        case "tabs": {
          const list = header.tabs;
          if (Array.isArray(list)) {
            tabs.push(...(list as PortableTab[]));
          }
          break;
        }
        case "file": {
          const path = header.path;
          const size = header.size;
          if (
            typeof path !== "string" ||
            typeof size !== "number" ||
            size < 0
          ) {
            throw new Error("Invalid file record in archive");
          }
          pendingFile = { path, size };
          break;
        }
        case "skipped": {
          if (typeof header.path === "string") {
            skipped.push(header.path);
          }
          break;
        }
        case "summary":
          break;
        default:
          // Forward-compatible: ignore unknown record types.
          break;
      }
    }
  };

  await new Promise<void>((resolve, reject) => {
    gunzip.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      try {
        consume();
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    gunzip.on("end", () => {
      try {
        consume();
        if (pendingFile) {
          reject(
            new Error(
              `Archive truncated: incomplete file "${pendingFile.path}"`,
            ),
          );
          return;
        }
        resolve();
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    gunzip.on("error", reject);
    input.on("error", reject);
  });

  if (!manifest) {
    throw new Error("Archive missing manifest record");
  }

  return { manifest, cookies, tabs, files, skipped };
}
