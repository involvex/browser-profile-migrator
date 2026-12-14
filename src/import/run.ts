import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import type {
  ImportOptions,
  ModuleResult,
  OpenTab,
  PortableTab,
} from "../types.ts";
import { requireBrowser } from "../browser/detect.ts";
import { getDefinition } from "../browser/registry.ts";
import { isBrowserRunning } from "../browser/process.ts";
import { resolveProfilePath } from "../browser/profiles.ts";
import { backupProfile } from "../backup/backup.ts";
import { readPortableArchive } from "../backup/read.ts";
import {
  connectOrLaunch,
  connectToDevToolsHttp,
  type CdpConnection,
} from "../cdp/client.ts";
import { openTabs } from "../cdp/tabs.ts";
import { applyCookiesFromList } from "../migrators/cookies.ts";
import { migrateBookmarks } from "../migrators/bookmarks.ts";
import { migrateHistory } from "../migrators/history.ts";

function stageArchiveFiles(files: Map<string, Buffer>): {
  dir: string;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), "bpm-import-"));
  for (const [rel, data] of files) {
    if (rel.includes("..") || rel.startsWith("/") || rel.includes("\\")) {
      continue;
    }
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, data);
  }
  return {
    dir,
    cleanup: () => {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    },
  };
}

function tabsToOpenTabs(tabs: PortableTab[]): OpenTab[] {
  return tabs.map((t, i) => ({
    targetId: `import-${i}`,
    url: t.url,
    title: t.title ?? t.url,
    type: "page",
  }));
}

function archiveMetaResult(
  archive: Awaited<ReturnType<typeof readPortableArchive>>,
  dryRun: boolean,
): ModuleResult {
  return {
    module: "archive",
    ok: true,
    dryRun,
    message: `Read portable archive from ${archive.manifest.sourceBrowser ?? archive.manifest.browserId ?? "unknown"}`,
    counts: {
      cookies: archive.cookies.length,
      tabs: archive.tabs.length,
      files: archive.files.size,
    },
  };
}

async function applyCookiesAndTabs(opts: {
  cdp: CdpConnection;
  cookies: Awaited<ReturnType<typeof readPortableArchive>>["cookies"];
  tabs: PortableTab[];
  includeCookies: boolean;
  includeTabs: boolean;
  cookieConflict: ImportOptions["cookieConflict"];
  results: ModuleResult[];
}): Promise<void> {
  if (opts.includeCookies) {
    if (opts.cookies.length === 0) {
      opts.results.push({
        module: "cookies",
        ok: true,
        dryRun: false,
        message: "No cookies in archive",
        counts: { set: 0 },
      });
    } else {
      opts.results.push(
        await applyCookiesFromList({
          target: opts.cdp,
          cookies: opts.cookies,
          cookieConflict: opts.cookieConflict,
          dryRun: false,
        }),
      );
    }
  }

  if (opts.includeTabs) {
    if (opts.tabs.length === 0) {
      opts.results.push({
        module: "tabs",
        ok: true,
        dryRun: false,
        message: "No tabs in archive",
        counts: { opened: 0 },
      });
    } else {
      const { opened, failed } = await openTabs(
        opts.cdp,
        tabsToOpenTabs(opts.tabs),
      );
      opts.results.push({
        module: "tabs",
        ok: failed === 0,
        dryRun: false,
        message:
          `Opened ${opened} tabs` + (failed ? ` (${failed} failed)` : ""),
        counts: { opened, failed, source: opts.tabs.length },
      });
    }
  }
}

async function runImportAndroid(
  options: ImportOptions,
): Promise<{ results: ModuleResult[]; backupPath: string | null }> {
  if (!existsSync(options.archivePath)) {
    throw new Error(`Archive not found: ${options.archivePath}`);
  }

  const archive = await readPortableArchive(options.archivePath);
  const results: ModuleResult[] = [archiveMetaResult(archive, options.dryRun)];

  if (!options.includeCookies && !options.includeTabs) {
    results.push({
      module: "android",
      ok: true,
      dryRun: options.dryRun,
      message: "Nothing to import (cookies and tabs disabled)",
    });
    return { results, backupPath: null };
  }

  if (options.dryRun) {
    if (options.includeCookies) {
      results.push({
        module: "cookies",
        ok: true,
        dryRun: true,
        message: `Would import ${archive.cookies.length} cookies via ${options.cdpEndpoint}`,
        counts: { cookies: archive.cookies.length },
      });
    }
    if (options.includeTabs) {
      results.push({
        module: "tabs",
        ok: true,
        dryRun: true,
        message: `Would open ${archive.tabs.length} tabs via ${options.cdpEndpoint}`,
        counts: { tabs: archive.tabs.length },
      });
    }
    return { results, backupPath: null };
  }

  let cdp: CdpConnection | null = null;
  try {
    cdp = await connectToDevToolsHttp(options.cdpEndpoint);
    await applyCookiesAndTabs({
      cdp,
      cookies: archive.cookies,
      tabs: archive.tabs,
      includeCookies: options.includeCookies,
      includeTabs: options.includeTabs,
      cookieConflict: options.cookieConflict,
      results,
    });
  } finally {
    cdp?.close();
  }

  return { results, backupPath: null };
}

export async function runImport(
  options: ImportOptions,
): Promise<{ results: ModuleResult[]; backupPath: string | null }> {
  if (options.android) {
    return runImportAndroid(options);
  }

  if (!options.target) {
    throw new Error("Desktop import requires a target browser id");
  }
  if (!existsSync(options.archivePath)) {
    throw new Error(`Archive not found: ${options.archivePath}`);
  }

  const archive = await readPortableArchive(options.archivePath);
  const targetBrowser = await requireBrowser(options.target);
  const targetDef = getDefinition(options.target);
  const targetProfilePath = resolveProfilePath(
    targetBrowser.userDataDir,
    options.targetProfile,
  );
  const targetRunning = await isBrowserRunning(targetDef);

  const needsFileAccess = options.includeBookmarks || options.includeHistory;
  if (needsFileAccess && !options.dryRun && targetRunning) {
    throw new Error(
      `${targetBrowser.displayName} is running.\n` +
        `Close it before importing bookmarks/history, then re-run.\n` +
        `Tip: import cookies/tabs only with --no-bookmarks --no-history.`,
    );
  }

  const results: ModuleResult[] = [archiveMetaResult(archive, options.dryRun)];

  let backupPath: string | null = null;
  if (!options.dryRun) {
    backupPath = await backupProfile({
      browserId: options.target,
      profileId: options.targetProfile,
      profilePath: targetProfilePath,
      scope: "core",
    });
  }

  const staged = stageArchiveFiles(archive.files);
  try {
    const sourceDisplayName =
      archive.manifest.sourceBrowser ?? archive.manifest.browserId ?? "Import";

    if (options.includeBookmarks) {
      results.push(
        migrateBookmarks({
          sourceProfilePath: staged.dir,
          targetProfilePath,
          sourceDisplayName,
          dryRun: options.dryRun,
        }),
      );
    }

    if (options.includeHistory) {
      results.push(
        migrateHistory({
          sourceProfilePath: staged.dir,
          targetProfilePath,
          dryRun: options.dryRun,
        }),
      );
    }

    const needsCdp = options.includeCookies || options.includeTabs;
    if (!needsCdp) {
      return { results, backupPath };
    }

    if (options.dryRun) {
      if (options.includeCookies) {
        results.push({
          module: "cookies",
          ok: true,
          dryRun: true,
          message: `Would import ${archive.cookies.length} cookies`,
          counts: { cookies: archive.cookies.length },
        });
      }
      if (options.includeTabs) {
        results.push({
          module: "tabs",
          ok: true,
          dryRun: true,
          message: `Would open ${archive.tabs.length} tabs`,
          counts: { tabs: archive.tabs.length },
        });
      }
      return { results, backupPath };
    }

    let targetCdp: CdpConnection | null = null;
    try {
      const targetIsRunning = await isBrowserRunning(targetDef);
      const preferExisting = targetIsRunning && !needsFileAccess;
      const targetConn = await connectOrLaunch({
        userDataDir: targetBrowser.userDataDir,
        executablePath: targetBrowser.executablePath,
        profileDirectory: options.targetProfile,
        preferExisting,
        running: targetIsRunning,
      });
      targetCdp = targetConn.connection;

      await applyCookiesAndTabs({
        cdp: targetCdp,
        cookies: archive.cookies,
        tabs: archive.tabs,
        includeCookies: options.includeCookies,
        includeTabs: options.includeTabs,
        cookieConflict: options.cookieConflict,
        results,
      });
    } finally {
      targetCdp?.close();
    }
  } finally {
    staged.cleanup();
  }

  return { results, backupPath };
}
