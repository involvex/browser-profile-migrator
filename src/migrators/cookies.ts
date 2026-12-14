import type { ModuleResult, MigrateOptions } from "../types.ts";
import type { CdpConnection } from "../cdp/client.ts";
import {
  cookieKey,
  getAllCookies,
  sanitizeCookiesForImport,
  setCookies,
  summarizeCookies,
} from "../cdp/cookies.ts";

export async function migrateCookies(opts: {
  source: CdpConnection;
  target: CdpConnection | null;
  options: MigrateOptions;
}): Promise<ModuleResult> {
  const raw = await getAllCookies(opts.source);
  const cookies = sanitizeCookiesForImport(raw);
  const summary = summarizeCookies(cookies);

  if (opts.options.dryRun || !opts.target) {
    return {
      module: "cookies",
      ok: true,
      dryRun: true,
      message: `Would migrate ${summary.total} cookies across ${summary.domains} domains (${summary.httpOnly} httpOnly)`,
      counts: summary,
    };
  }

  let toWrite = cookies;
  if (opts.options.cookieConflict === "skip") {
    const existing = sanitizeCookiesForImport(await getAllCookies(opts.target));
    const existingKeys = new Set(existing.map(cookieKey));
    toWrite = cookies.filter((c) => !existingKeys.has(cookieKey(c)));
  }

  const { set, failed } = await setCookies(opts.target, toWrite);

  return {
    module: "cookies",
    ok: failed === 0,
    dryRun: false,
    message: `Migrated ${set} cookies` + (failed ? ` (${failed} failed)` : ""),
    counts: { set, failed, source: summary.total },
  };
}
