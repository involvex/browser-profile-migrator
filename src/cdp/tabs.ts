import type { OpenTab } from "../types.ts";
import type { CdpConnection } from "./client.ts";
import { getOpenTabsFromSession } from "../sessions/snss.ts";

type TargetInfo = {
  targetId: string;
  type: string;
  title: string;
  url: string;
  faviconUrl?: string;
  attached?: boolean;
};

const SKIP_URL_PREFIXES = [
  "chrome://",
  "chrome-extension://",
  "edge://",
  "brave://",
  "devtools://",
  "about:",
  "chrome-untrusted://",
];

export async function getOpenTabsFromCdp(
  connection: CdpConnection,
): Promise<OpenTab[]> {
  try {
    await connection.send("Target.setDiscoverTargets", { discover: true });
  } catch {
    // optional
  }

  const result = await connection.send<{ targetInfos: TargetInfo[] }>(
    "Target.getTargets",
  );
  const tabs: OpenTab[] = [];

  for (const t of result.targetInfos ?? []) {
    if (t.type !== "page") {
      continue;
    }
    if (!t.url || SKIP_URL_PREFIXES.some((p) => t.url.startsWith(p))) {
      continue;
    }
    tabs.push({
      targetId: t.targetId,
      url: t.url,
      title: t.title || t.url,
      faviconUrl: t.faviconUrl,
      type: t.type,
    });
  }

  return tabs;
}

/**
 * Prefer Session_* SNSS (includes sleeping/discarded Edge tabs).
 * Fall back to / merge with live CDP page targets.
 */
export async function getOpenTabs(opts: {
  connection: CdpConnection;
  profilePath: string;
}): Promise<OpenTab[]> {
  const fromSession = await getOpenTabsFromSession(opts.profilePath);
  const fromCdp = await getOpenTabsFromCdp(opts.connection);

  if (fromSession.length === 0) {
    return fromCdp;
  }

  // Session file is authoritative for sleeping tabs; keep CDP-only URLs too.
  const seen = new Set(fromSession.map((t) => t.url));
  const merged = [...fromSession];
  for (const t of fromCdp) {
    if (!seen.has(t.url)) {
      seen.add(t.url);
      merged.push(t);
    }
  }
  return merged;
}

export async function openTabs(
  connection: CdpConnection,
  tabs: OpenTab[],
): Promise<{ opened: number; failed: number }> {
  let opened = 0;
  let failed = 0;

  for (const tab of tabs) {
    try {
      await connection.send("Target.createTarget", { url: tab.url });
      opened += 1;
    } catch {
      failed += 1;
    }
  }

  return { opened, failed };
}
