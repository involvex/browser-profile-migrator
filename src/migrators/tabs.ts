import type { ModuleResult, MigrateOptions } from "../types.ts";
import type { CdpConnection } from "../cdp/client.ts";
import { getOpenTabs, openTabs } from "../cdp/tabs.ts";

export async function migrateTabs(opts: {
  source: CdpConnection;
  sourceProfilePath: string;
  target: CdpConnection | null;
  options: MigrateOptions;
}): Promise<ModuleResult> {
  const tabs = await getOpenTabs({
    connection: opts.source,
    profilePath: opts.sourceProfilePath,
  });

  if (opts.options.dryRun || !opts.target) {
    return {
      module: "tabs",
      ok: true,
      dryRun: true,
      message: `Would open ${tabs.length} tabs in target browser`,
      counts: { tabs: tabs.length },
    };
  }

  const { opened, failed } = await openTabs(opts.target, tabs);
  return {
    module: "tabs",
    ok: failed === 0,
    dryRun: false,
    message: `Opened ${opened} tabs` + (failed ? ` (${failed} failed)` : ""),
    counts: { opened, failed, source: tabs.length },
  };
}
