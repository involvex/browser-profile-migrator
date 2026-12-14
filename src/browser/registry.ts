import { homedir } from "node:os";
import { join } from "node:path";
import type { BrowserId } from "../types.ts";

export type BrowserDefinition = {
  id: BrowserId;
  displayName: string;
  /** Relative path under LOCALAPPDATA */
  userDataRelative: string;
  /** Common install locations (first existing wins) */
  executableCandidates: string[];
  processNames: string[];
};

function localAppData(): string {
  return process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
}

function programFiles(): string {
  return process.env.PROGRAMFILES ?? "C:\\Program Files";
}

function programFilesX86(): string {
  return process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)";
}

export const BROWSER_DEFINITIONS: BrowserDefinition[] = [
  {
    id: "edge",
    displayName: "Microsoft Edge",
    userDataRelative: join("Microsoft", "Edge", "User Data"),
    executableCandidates: [
      join(programFilesX86(), "Microsoft", "Edge", "Application", "msedge.exe"),
      join(programFiles(), "Microsoft", "Edge", "Application", "msedge.exe"),
    ],
    processNames: ["msedge"],
  },
  {
    id: "chrome",
    displayName: "Google Chrome",
    userDataRelative: join("Google", "Chrome", "User Data"),
    executableCandidates: [
      join(programFiles(), "Google", "Chrome", "Application", "chrome.exe"),
      join(programFilesX86(), "Google", "Chrome", "Application", "chrome.exe"),
    ],
    processNames: ["chrome"],
  },
  {
    id: "brave",
    displayName: "Brave",
    userDataRelative: join("BraveSoftware", "Brave-Browser", "User Data"),
    executableCandidates: [
      join(
        programFiles(),
        "BraveSoftware",
        "Brave-Browser",
        "Application",
        "brave.exe",
      ),
      join(
        localAppData(),
        "BraveSoftware",
        "Brave-Browser",
        "Application",
        "brave.exe",
      ),
    ],
    processNames: ["brave"],
  },
  {
    id: "brave-nightly",
    displayName: "Brave Nightly",
    userDataRelative: join(
      "BraveSoftware",
      "Brave-Browser-Nightly",
      "User Data",
    ),
    executableCandidates: [
      join(
        programFiles(),
        "BraveSoftware",
        "Brave-Browser-Nightly",
        "Application",
        "brave.exe",
      ),
      join(
        localAppData(),
        "BraveSoftware",
        "Brave-Browser-Nightly",
        "Application",
        "brave.exe",
      ),
    ],
    processNames: ["brave"],
  },
  {
    id: "vivaldi",
    displayName: "Vivaldi",
    userDataRelative: join("Vivaldi", "User Data"),
    executableCandidates: [
      join(localAppData(), "Vivaldi", "Application", "vivaldi.exe"),
      join(programFiles(), "Vivaldi", "Application", "vivaldi.exe"),
    ],
    processNames: ["vivaldi"],
  },
  {
    id: "opera-gx",
    displayName: "Opera GX",
    userDataRelative: join("Opera Software", "Opera GX Stable"),
    executableCandidates: [
      join(
        localAppData(),
        "Programs",
        "Opera GX",
        "opera.exe",
      ),
    ],
    processNames: ["opera"],
  },
];

export function getDefinition(id: BrowserId): BrowserDefinition {
  const def = BROWSER_DEFINITIONS.find((b) => b.id === id);
  if (!def) {
    throw new Error(`Unknown browser: ${id}`);
  }
  return def;
}

export function userDataDir(id: BrowserId): string {
  return join(localAppData(), getDefinition(id).userDataRelative);
}

export function parseBrowserId(raw: string): BrowserId {
  const normalized = raw.trim().toLowerCase().replace(/_/g, "-");
  const aliases: Record<string, BrowserId> = {
    edge: "edge",
    msedge: "edge",
    chrome: "chrome",
    brave: "brave",
    "brave-nightly": "brave-nightly",
    bravenightly: "brave-nightly",
    nightly: "brave-nightly",
    vivaldi: "vivaldi",
    "opera-gx": "opera-gx",
    operagx: "opera-gx",
    opera: "opera-gx",
  };
  const id = aliases[normalized];
  if (!id) {
    throw new Error(
      `Unknown browser "${raw}". Use: edge, chrome, brave, brave-nightly, vivaldi, opera-gx`,
    );
  }
  return id;
}
