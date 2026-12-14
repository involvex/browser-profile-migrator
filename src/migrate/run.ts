import type { MigrateOptions, ModuleResult } from "../types.ts";
import { requireBrowser } from "../browser/detect.ts";
import { getDefinition } from "../browser/registry.ts";
import { isBrowserRunning } from "../browser/process.ts";
import { resolveProfilePath } from "../browser/profiles.ts";
import { backupProfile } from "../backup/backup.ts";
import { connectOrLaunch, type CdpConnection } from "../cdp/client.ts";
import { migrateCookies } from "../migrators/cookies.ts";
import { migrateBookmarks } from "../migrators/bookmarks.ts";
import { migrateHistory } from "../migrators/history.ts";
import { migrateTabs } from "../migrators/tabs.ts";

function needsFileAccess(options: MigrateOptions): boolean {
  return options.includeBookmarks || options.includeHistory;
}

function needsCdp(options: MigrateOptions): boolean {
  return options.includeCookies || options.includeTabs;
}

export async function runMigrate(
  options: MigrateOptions,
): Promise<{ results: ModuleResult[]; backupPath: string | null }> {
  const sourceBrowser = await requireBrowser(options.source);
  const targetBrowser = await requireBrowser(options.target);

  const sourceProfilePath = resolveProfilePath(
    sourceBrowser.userDataDir,
    options.sourceProfile,
  );
  const targetProfilePath = resolveProfilePath(
    targetBrowser.userDataDir,
    options.targetProfile,
  );

  const sourceDef = getDefinition(options.source);
  const targetDef = getDefinition(options.target);

  const sourceRunning = await isBrowserRunning(sourceDef);
  const targetRunning = await isBrowserRunning(targetDef);

  // Bookmarks/history write into target SQLite/JSON — target must be closed.
  if (needsFileAccess(options) && !options.dryRun && targetRunning) {
    throw new Error(
      `${targetBrowser.displayName} is running.\n` +
        `Close it before migrating bookmarks/history, then re-run.\n` +
        `Tip: migrate files first (default), then cookies with --no-bookmarks --no-history --cookies.`,
    );
  }

  let backupPath: string | null = null;
  if (!options.dryRun) {
    backupPath = await backupProfile({
      browserId: options.target,
      profileId: options.targetProfile,
      profilePath: targetProfilePath,
      scope: "core",
    });
  }

  const results: ModuleResult[] = [];

  // --- File modules (target closed) ---
  if (options.includeBookmarks) {
    results.push(
      await migrateBookmarks({
        sourceProfilePath,
        targetProfilePath,
        sourceDisplayName: sourceBrowser.displayName,
        dryRun: options.dryRun,
      }),
    );
  }

  if (options.includeHistory) {
    results.push(
      await migrateHistory({
        sourceProfilePath,
        targetProfilePath,
        dryRun: options.dryRun,
      }),
    );
  }

  // --- CDP modules (browsers open / launched) ---
  if (!needsCdp(options)) {
    return { results, backupPath };
  }

  let sourceCdp: CdpConnection | null = null;
  let targetCdp: CdpConnection | null = null;

  try {
    if (!sourceRunning && !sourceBrowser.executablePath && !options.dryRun) {
      throw new Error(
        `${sourceBrowser.displayName} is not running and its executable was not found.`,
      );
    }

    // Dry-run cookies/tabs still needs source CDP to count real cookies/tabs.
    const sourceConn = await connectOrLaunch({
      userDataDir: sourceBrowser.userDataDir,
      executablePath: sourceBrowser.executablePath,
      profileDirectory: options.sourceProfile,
      preferExisting: sourceRunning,
      running: sourceRunning,
    });
    sourceCdp = sourceConn.connection;

    if (!options.dryRun) {
      // After file modules, target should still be closed — launch with debugging.
      const targetIsRunning = await isBrowserRunning(targetDef);
      const preferExisting = targetIsRunning && !needsFileAccess(options);
      const targetConn = await connectOrLaunch({
        userDataDir: targetBrowser.userDataDir,
        executablePath: targetBrowser.executablePath,
        profileDirectory: options.targetProfile,
        preferExisting,
        running: targetIsRunning,
      });
      targetCdp = targetConn.connection;
    }

    if (options.includeCookies) {
      results.push(
        await migrateCookies({
          source: sourceCdp,
          target: targetCdp,
          options,
        }),
      );
    }

    if (options.includeTabs) {
      results.push(
        await migrateTabs({
          source: sourceCdp,
          sourceProfilePath,
          target: targetCdp,
          options,
        }),
      );
    }
  } finally {
    sourceCdp?.close();
    targetCdp?.close();
  }

  return { results, backupPath };
}
