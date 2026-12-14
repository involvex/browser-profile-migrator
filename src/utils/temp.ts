import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export function tempPath(prefix: string): string {
  const dir = process.env.TEMP ?? process.env.TMPDIR ?? "/tmp";
  return join(dir, `${prefix}-${randomUUID()}.db`);
}

export function cleanupFiles(...paths: string[]): void {
  for (const p of paths) {
    try {
      if (existsSync(p)) {
        unlinkSync(p);
      }
    } catch {
      // ignore
    }
  }
}
