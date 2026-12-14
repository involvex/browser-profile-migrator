import { existsSync } from "node:fs";
import type { DetectedBrowser } from "../types.ts";
import { isBrowserRunning, resolveExecutable } from "./process.ts";
import { listProfiles } from "./profiles.ts";
import { BROWSER_DEFINITIONS, userDataDir } from "./registry.ts";

export async function detectBrowsers(): Promise<DetectedBrowser[]> {
  const found: DetectedBrowser[] = [];

  for (const def of BROWSER_DEFINITIONS) {
    const dir = userDataDir(def.id);
    if (!existsSync(dir)) {
      continue;
    }
    const profiles = listProfiles(dir);
    if (profiles.length === 0) {
      continue;
    }
    found.push({
      id: def.id,
      displayName: def.displayName,
      userDataDir: dir,
      profiles,
      running: await isBrowserRunning(def),
      executablePath: resolveExecutable(def),
    });
  }

  return found;
}

export async function requireBrowser(
  id: Parameters<typeof userDataDir>[0],
): Promise<DetectedBrowser> {
  const all = await detectBrowsers();
  const match = all.find((b) => b.id === id);
  if (!match) {
    throw new Error(
      `Browser "${id}" not found. Run "profile-migrator detect" first.`,
    );
  }
  return match;
}
