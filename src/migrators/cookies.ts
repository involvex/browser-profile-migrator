import type {
  CookieConflictMode,
  ModuleResult,
  MigrateOptions,
  CdpCookie,
} from "../types.ts";
import type { CdpConnection } from "../cdp/client.ts";
import {
  cookieKey,
  getAllCookies,
  sanitizeCookiesForImport,
  setCookies,
  summarizeCookies,
} from "../cdp/cookies.ts";

/** Apply a cookie list to a target CDP connection (no source browser needed). */
export async function applyCookiesFromList(opts: {
  target: CdpConnection;
  cookies: CdpCookie[];
  cookieConflict: CookieConflictMode;
  dryRun: boolean;
}): Promise<ModuleResult> {
  const cookies = sanitizeCookiesForImport(opts.cookies);
  const summary = summarizeCookies(cookies);

  if (opts.dryRun) {
    return {
      module: "cookies",
      ok: true,
      dryRun: true,
      message: `Would import ${summary.total} cookies across ${summary.domains} domains (${summary.httpOnly} httpOnly)`,
      counts: summary,
    };
  }

  let toWrite = cookies;
  if (opts.cookieConflict === "skip") {
    const existing = sanitizeCookiesForImport(await getAllCookies(opts.target));
    const existingKeys = new Set(existing.map(cookieKey));
    toWrite = cookies.filter((c) => !existingKeys.has(cookieKey(c)));
  }

  const { set, failed } = await setCookies(opts.target, toWrite);

  return {
    module: "cookies",
    ok: failed === 0,
    dryRun: false,
    message: `Imported ${set} cookies` + (failed ? ` (${failed} failed)` : ""),
    counts: { set, failed, source: summary.total },
  };
}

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

  return applyCookiesFromList({
    target: opts.target,
    cookies,
    cookieConflict: opts.options.cookieConflict,
    dryRun: false,
  });
}
