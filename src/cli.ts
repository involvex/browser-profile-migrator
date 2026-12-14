import { Command } from "commander";
import { detectBrowsers, requireBrowser } from "./browser/detect.ts";
import { parseBrowserId } from "./browser/registry.ts";
import { backupProfile } from "./backup/backup.ts";
import { resolveProfilePath } from "./browser/profiles.ts";
import { inspectProfile } from "./inspect/inspect.ts";
import { runMigrate } from "./migrate/run.ts";
import { runExport } from "./export/run.ts";
import { runImport } from "./import/run.ts";
import type {
  BrowserId,
  CookieConflictMode,
  ExportOptions,
  ImportOptions,
  MigrateOptions,
  ModuleResult,
} from "./types.ts";

function printDetect(): Promise<void> {
  return detectBrowsers().then((browsers) => {
    if (browsers.length === 0) {
      console.log("No Chromium browser profiles found under %LOCALAPPDATA%.");
      return;
    }
    console.log("Found:\n");
    let i = 1;
    for (const b of browsers) {
      for (const p of b.profiles) {
        console.log(`[${i}] ${b.displayName} (${b.id})`);
        console.log(`    Profile: ${p.id} — ${p.name}`);
        console.log(`    Path: ${p.path}`);
        console.log(`    Running: ${b.running ? "yes" : "no"}`);
        console.log("");
        i += 1;
      }
    }
  });
}

export function buildCli(): Command {
  const program = new Command();

  program
    .name("profile-migrator")
    .description(
      "Migrate cookies, bookmarks, history, and tabs between Chromium browsers (Windows desktop + Android via adb CDP)",
    )
    .version("0.1.0");

  program
    .command("detect")
    .description("List installed Chromium browser profiles")
    .action(async () => {
      await printDetect();
    });

  program
    .command("inspect")
    .description("Show profile stats (cookies, history, extensions, …)")
    .argument("<browser>", "Browser id (edge, brave-nightly, chrome, …)")
    .option("-p, --profile <name>", "Profile directory name", "Default")
    .action(async (browserRaw: string, opts: { profile: string }) => {
      const id = parseBrowserId(browserRaw);
      const browser = await requireBrowser(id);
      console.log(inspectProfile(browser, opts.profile));
    });

  program
    .command("backup")
    .description("Backup a browser profile into ./backups")
    .argument("<browser>", "Browser id")
    .option("-p, --profile <name>", "Profile directory name", "Default")
    .option(
      "--full",
      "Include extensions, IndexedDB, Local Storage (slower)",
      false,
    )
    .action(
      async (browserRaw: string, opts: { profile: string; full?: boolean }) => {
        const id = parseBrowserId(browserRaw);
        const browser = await requireBrowser(id);
        const profilePath = resolveProfilePath(
          browser.userDataDir,
          opts.profile,
        );
        const path = await backupProfile({
          browserId: id,
          profileId: opts.profile,
          profilePath,
          scope: opts.full ? "full" : "core",
        });
        console.log(`Backup written: ${path}`);
      },
    );

  program
    .command("migrate")
    .description("Migrate data from one browser profile to another")
    .argument("[source]", "Source browser id", "edge")
    .argument("[target]", "Target browser id", "brave-nightly")
    .option("--source <id>", "Source browser id (overrides positional)")
    .option("--target <id>", "Target browser id (overrides positional)")
    .option("--profile <name>", "Profile for both (default: Default)")
    .option("--source-profile <name>", "Source profile directory")
    .option("--target-profile <name>", "Target profile directory")
    .option("--dry-run", "Plan only; do not write", false)
    .option("--cookies", "Migrate cookies via CDP", true)
    .option("--no-cookies", "Skip cookies")
    .option("--bookmarks", "Migrate bookmarks", true)
    .option("--no-bookmarks", "Skip bookmarks")
    .option("--history", "Migrate history", true)
    .option("--no-history", "Skip history")
    .option("--tabs", "Migrate open tabs via CDP", false)
    .option("--no-tabs", "Skip tabs")
    .option("--cookie-conflict <mode>", "replace | skip", "replace")
    .action(
      async (
        sourcePos: string,
        targetPos: string,
        opts: {
          source?: string;
          target?: string;
          profile?: string;
          sourceProfile?: string;
          targetProfile?: string;
          dryRun?: boolean;
          cookies?: boolean;
          bookmarks?: boolean;
          history?: boolean;
          tabs?: boolean;
          cookieConflict?: string;
        },
      ) => {
        const source = parseBrowserId(opts.source ?? sourcePos);
        const target = parseBrowserId(opts.target ?? targetPos);
        const profile = opts.profile ?? "Default";
        const conflict = (opts.cookieConflict ??
          "replace") as CookieConflictMode;
        if (conflict !== "replace" && conflict !== "skip") {
          throw new Error('--cookie-conflict must be "replace" or "skip"');
        }

        const options: MigrateOptions = {
          source,
          target,
          sourceProfile: opts.sourceProfile ?? profile,
          targetProfile: opts.targetProfile ?? profile,
          dryRun: Boolean(opts.dryRun),
          includeCookies: opts.cookies !== false,
          includeBookmarks: opts.bookmarks !== false,
          includeHistory: opts.history !== false,
          includeTabs: Boolean(opts.tabs),
          cookieConflict: conflict,
        };

        await executeMigrate(options);
      },
    );

  program
    .command("export")
    .description(
      "Export a portable archive (./exports/*.bpm.gz) with CDP cookies + files",
    )
    .argument("<browser>", "Source browser id")
    .option("-p, --profile <name>", "Profile directory name", "Default")
    .option("-o, --out <path>", "Output .bpm.gz path")
    .option("--cookies", "Include decrypted cookies via CDP", true)
    .option("--no-cookies", "Skip cookies")
    .option("--bookmarks", "Include Bookmarks file", true)
    .option("--no-bookmarks", "Skip bookmarks")
    .option("--history", "Include History/Favicons", true)
    .option("--no-history", "Skip history")
    .option("--tabs", "Include open tab URLs", false)
    .option("--no-tabs", "Skip tabs")
    .action(
      async (
        browserRaw: string,
        opts: {
          profile: string;
          out?: string;
          cookies?: boolean;
          bookmarks?: boolean;
          history?: boolean;
          tabs?: boolean;
        },
      ) => {
        const source = parseBrowserId(browserRaw);
        const options: ExportOptions = {
          source,
          sourceProfile: opts.profile,
          outPath: opts.out,
          includeCookies: opts.cookies !== false,
          includeBookmarks: opts.bookmarks !== false,
          includeHistory: opts.history !== false,
          includeTabs: Boolean(opts.tabs),
        };
        await executeExport(options);
      },
    );

  program
    .command("import")
    .description(
      "Import a portable .bpm.gz into a desktop browser or Android via CDP",
    )
    .argument("<archive>", "Path to .bpm.gz archive")
    .argument("[target]", "Target browser id (desktop; omit with --android)")
    .option("-p, --profile <name>", "Target profile directory", "Default")
    .option("--android", "Import cookies/tabs via adb-forwarded CDP", false)
    .option(
      "--cdp-endpoint <url>",
      "DevTools HTTP base (Android)",
      "http://127.0.0.1:9222",
    )
    .option("--dry-run", "Plan only; do not write", false)
    .option("--cookies", "Import cookies", true)
    .option("--no-cookies", "Skip cookies")
    .option("--bookmarks", "Import bookmarks (desktop)", true)
    .option("--no-bookmarks", "Skip bookmarks")
    .option("--history", "Import history (desktop)", true)
    .option("--no-history", "Skip history")
    .option("--tabs", "Open tab URLs", false)
    .option("--no-tabs", "Skip tabs")
    .option("--cookie-conflict <mode>", "replace | skip", "replace")
    .action(
      async (
        archive: string,
        targetPos: string | undefined,
        opts: {
          profile: string;
          android?: boolean;
          cdpEndpoint?: string;
          dryRun?: boolean;
          cookies?: boolean;
          bookmarks?: boolean;
          history?: boolean;
          tabs?: boolean;
          cookieConflict?: string;
        },
      ) => {
        const android = Boolean(opts.android);
        const conflict = (opts.cookieConflict ??
          "replace") as CookieConflictMode;
        if (conflict !== "replace" && conflict !== "skip") {
          throw new Error('--cookie-conflict must be "replace" or "skip"');
        }

        let target: BrowserId | undefined;
        if (!android) {
          if (!targetPos) {
            throw new Error(
              "Desktop import requires <target> browser id, or pass --android",
            );
          }
          target = parseBrowserId(targetPos);
        }

        const options: ImportOptions = {
          archivePath: archive,
          target,
          targetProfile: opts.profile,
          dryRun: Boolean(opts.dryRun),
          includeCookies: opts.cookies !== false,
          includeBookmarks: android ? false : opts.bookmarks !== false,
          includeHistory: android ? false : opts.history !== false,
          includeTabs: Boolean(opts.tabs),
          cookieConflict: conflict,
          android,
          cdpEndpoint: opts.cdpEndpoint ?? "http://127.0.0.1:9222",
        };
        await executeImport(options);
      },
    );

  return program;
}

function printResults(
  results: ModuleResult[],
  backupPath: string | null,
): void {
  if (backupPath) {
    console.log(`Backup: ${backupPath}`);
    console.log("");
  }

  for (const r of results) {
    const tag = r.dryRun ? "DRY" : r.ok ? "OK" : "FAIL";
    console.log(`[${tag}] ${r.module}: ${r.message}`);
    if (r.counts) {
      console.log(`       ${JSON.stringify(r.counts)}`);
    }
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

async function executeMigrate(options: MigrateOptions): Promise<void> {
  console.log(
    `${options.dryRun ? "[dry-run] " : ""}Migrate ${options.source}/${options.sourceProfile} → ${options.target}/${options.targetProfile}`,
  );
  console.log(
    `Modules: cookies=${options.includeCookies} bookmarks=${options.includeBookmarks} history=${options.includeHistory} tabs=${options.includeTabs}`,
  );
  console.log("");

  const { results, backupPath } = await runMigrate(options);
  printResults(results, backupPath);
}

async function executeExport(options: ExportOptions): Promise<void> {
  console.warn(
    "Warning: export archives may contain plaintext session cookies. Treat .bpm.gz as a secret.",
  );
  console.log(
    `Export ${options.source}/${options.sourceProfile}` +
      (options.outPath ? ` → ${options.outPath}` : " → ./exports/"),
  );
  console.log(
    `Modules: cookies=${options.includeCookies} bookmarks=${options.includeBookmarks} history=${options.includeHistory} tabs=${options.includeTabs}`,
  );
  console.log("");

  const { archivePath, results } = await runExport(options);
  console.log(`Archive: ${archivePath}`);
  console.log("");
  printResults(results, null);
}

async function executeImport(options: ImportOptions): Promise<void> {
  if (options.android) {
    console.log(
      `${options.dryRun ? "[dry-run] " : ""}Import ${options.archivePath} → Android CDP (${options.cdpEndpoint})`,
    );
    console.log(
      `Modules: cookies=${options.includeCookies} tabs=${options.includeTabs}`,
    );
    console.log(
      "Prerequisite: adb forward tcp:9222 localabstract:chrome_devtools_remote",
    );
  } else {
    console.log(
      `${options.dryRun ? "[dry-run] " : ""}Import ${options.archivePath} → ${options.target}/${options.targetProfile}`,
    );
    console.log(
      `Modules: cookies=${options.includeCookies} bookmarks=${options.includeBookmarks} history=${options.includeHistory} tabs=${options.includeTabs}`,
    );
  }
  console.log("");

  const { results, backupPath } = await runImport(options);
  printResults(results, backupPath);
}

export type { BrowserId };
