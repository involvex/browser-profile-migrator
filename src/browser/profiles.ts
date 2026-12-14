import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ProfileInfo } from "../types.ts";

type LocalState = {
  profile?: {
    info_cache?: Record<
      string,
      {
        name?: string;
      }
    >;
    last_used?: string;
  };
};

function isProfileDir(userDataDir: string, name: string): boolean {
  const path = join(userDataDir, name);
  if (!existsSync(path) || !statSync(path).isDirectory()) {
    return false;
  }
  // Chromium profiles contain Preferences or a Cookies DB.
  return (
    existsSync(join(path, "Preferences")) ||
    existsSync(join(path, "Network", "Cookies")) ||
    existsSync(join(path, "Cookies"))
  );
}

export function listProfiles(userDataDir: string): ProfileInfo[] {
  if (!existsSync(userDataDir)) {
    return [];
  }

  let infoCache: Record<string, { name?: string }> = {};
  const localStatePath = join(userDataDir, "Local State");
  if (existsSync(localStatePath)) {
    try {
      const raw = JSON.parse(
        readFileSync(localStatePath, "utf8"),
      ) as LocalState;
      infoCache = raw.profile?.info_cache ?? {};
    } catch {
      // ignore malformed Local State
    }
  }

  const entries = readdirSync(userDataDir);
  const profileIds = entries.filter(
    (name) => name === "Default" || /^Profile \d+$/i.test(name),
  );

  const profiles: ProfileInfo[] = [];
  for (const id of profileIds) {
    if (!isProfileDir(userDataDir, id)) {
      continue;
    }
    const display = infoCache[id]?.name?.trim() || id;
    profiles.push({
      id,
      name: display,
      path: join(userDataDir, id),
    });
  }

  // Opera GX uses a flatter layout where User Data IS the profile.
  if (profiles.length === 0 && existsSync(join(userDataDir, "Preferences"))) {
    profiles.push({
      id: "Default",
      name: "Default",
      path: userDataDir,
    });
  }

  return profiles.sort((a, b) => a.id.localeCompare(b.id));
}

export function resolveProfilePath(
  userDataDir: string,
  profileId: string,
): string {
  const profiles = listProfiles(userDataDir);
  const match = profiles.find(
    (p) =>
      p.id.toLowerCase() === profileId.toLowerCase() ||
      p.name.toLowerCase() === profileId.toLowerCase(),
  );
  if (!match) {
    const known = profiles.map((p) => p.id).join(", ") || "(none)";
    throw new Error(
      `Profile "${profileId}" not found under ${userDataDir}. Known: ${known}`,
    );
  }
  return match.path;
}
