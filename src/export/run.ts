import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ExportOptions, ModuleResult, PortableTab } from "../types.ts";
import { requireBrowser } from "../browser/detect.ts";
import { getDefinition } from "../browser/registry.ts";
import { isBrowserRunning } from "../browser/process.ts";
import { resolveProfilePath } from "../browser/profiles.ts";
import { writePortableExport } from "../backup/portable.ts";
import { connectOrLaunch, type CdpConnection } from "../cdp/client.ts";
import {
  getAllCookies,
  sanitizeCookiesForImport,
  summarizeCookies,
} from "../cdp/cookies.ts";
import { getOpenTabs } from "../cdp/tabs.ts";
import type { CdpCookie } from "../types.ts";

export async function runExport(
  options: ExportOptions,
): Promise<{ archivePath: string; results: ModuleResult[] }> {
  const sourceBrowser = await requireBrowser(options.source);
  const sourceDef = getDefinition(options.source);
  const sourceProfilePath = resolveProfilePath(
    sourceBrowser.userDataDir,
    options.sourceProfile,
  );
  const sourceRunning = await isBrowserRunning(sourceDef);

  const results: ModuleResult[] = [];
  let cookies: CdpCookie[] = [];
  let tabs: PortableTab[] = [];

  const needsCdp = options.includeCookies || options.includeTabs;
  let sourceCdp: CdpConnection | null = null;

  try {
    if (needsCdp) {
      const conn = await connectOrLaunch({
        userDataDir: sourceBrowser.userDataDir,
        executablePath: sourceBrowser.executablePath,
        profileDirectory: options.sourceProfile,
        preferExisting: sourceRunning,
        running: sourceRunning,
      });
      sourceCdp = conn.connection;

      if (options.includeCookies) {
        const raw = await getAllCookies(sourceCdp);
        cookies = sanitizeCookiesForImport(raw);
        const summary = summarizeCookies(cookies);
        results.push({
          module: "cookies",
          ok: true,
          dryRun: false,
          message: `Exported ${summary.total} cookies across ${summary.domains} domains`,
          counts: summary,
        });
      }

      if (options.includeTabs) {
        const open = await getOpenTabs({
          connection: sourceCdp,
          profilePath: sourceProfilePath,
        });
        tabs = open.map((t) => ({ url: t.url, title: t.title }));
        results.push({
          module: "tabs",
          ok: true,
          dryRun: false,
          message: `Exported ${tabs.length} tab URLs`,
          counts: { tabs: tabs.length },
        });
      }
    }

    const filePaths: { rel: string; abs: string }[] = [];
    if (options.includeBookmarks) {
      for (const name of ["Bookmarks", "Bookmarks.bak"]) {
        const abs = join(sourceProfilePath, name);
        if (existsSync(abs)) {
          filePaths.push({ rel: name, abs });
        }
      }
    }
    if (options.includeHistory) {
      for (const name of [
        "History",
        "History-journal",
        "Favicons",
        "Favicons-journal",
      ]) {
        const abs = join(sourceProfilePath, name);
        if (existsSync(abs)) {
          filePaths.push({ rel: name, abs });
        }
      }
    }

    const archivePath = await writePortableExport({
      sourceBrowser: options.source,
      sourceProfile: options.sourceProfile,
      profilePath: sourceProfilePath,
      outPath: options.outPath,
      modules: {
        cookies: options.includeCookies,
        bookmarks: options.includeBookmarks,
        history: options.includeHistory,
        tabs: options.includeTabs,
      },
      cookies,
      tabs,
      filePaths,
    });

    if (options.includeBookmarks) {
      const n = filePaths.filter((f) => f.rel.startsWith("Bookmarks")).length;
      results.push({
        module: "bookmarks",
        ok: true,
        dryRun: false,
        message:
          n > 0
            ? `Included ${n} bookmarks file(s)`
            : "No Bookmarks file in source profile",
        counts: { files: n },
      });
    }
    if (options.includeHistory) {
      const n = filePaths.filter(
        (f) => f.rel.startsWith("History") || f.rel.startsWith("Favicons"),
      ).length;
      results.push({
        module: "history",
        ok: true,
        dryRun: false,
        message:
          n > 0
            ? `Included ${n} history/favicon file(s)`
            : "No History database in source profile",
        counts: { files: n },
      });
    }

    results.push({
      module: "archive",
      ok: true,
      dryRun: false,
      message:
        "Wrote portable archive (plaintext cookies if cookies module enabled)",
      counts: {
        cookies: cookies.length,
        tabs: tabs.length,
        files: filePaths.length,
      },
    });

    return { archivePath, results };
  } finally {
    sourceCdp?.close();
  }
}
