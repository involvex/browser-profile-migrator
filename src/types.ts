export type BrowserId =
  "edge" | "chrome" | "brave" | "brave-nightly" | "vivaldi" | "opera-gx";

export type ProfileInfo = {
  id: string;
  name: string;
  path: string;
};

export type DetectedBrowser = {
  id: BrowserId;
  displayName: string;
  userDataDir: string;
  profiles: ProfileInfo[];
  running: boolean;
  executablePath: string | null;
};

export type CookieConflictMode = "replace" | "skip";

export type MigrateOptions = {
  source: BrowserId;
  target: BrowserId;
  sourceProfile: string;
  targetProfile: string;
  dryRun: boolean;
  includeCookies: boolean;
  includeBookmarks: boolean;
  includeHistory: boolean;
  includeTabs: boolean;
  cookieConflict: CookieConflictMode;
};

export type ExportOptions = {
  source: BrowserId;
  sourceProfile: string;
  outPath?: string;
  includeCookies: boolean;
  includeBookmarks: boolean;
  includeHistory: boolean;
  includeTabs: boolean;
};

export type ImportOptions = {
  archivePath: string;
  /** Desktop target browser; unused when android is true. */
  target?: BrowserId;
  targetProfile: string;
  dryRun: boolean;
  includeCookies: boolean;
  includeBookmarks: boolean;
  includeHistory: boolean;
  includeTabs: boolean;
  cookieConflict: CookieConflictMode;
  android: boolean;
  /** HTTP base for adb-forwarded DevTools, e.g. http://127.0.0.1:9222 */
  cdpEndpoint: string;
};

export type PortableTab = {
  url: string;
  title?: string;
};

export type ModuleResult = {
  module: string;
  ok: boolean;
  dryRun: boolean;
  message: string;
  counts?: Record<string, number>;
};

export type CdpCookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  size: number;
  httpOnly: boolean;
  secure: boolean;
  session: boolean;
  sameSite?: "Strict" | "Lax" | "None";
  priority?: string;
  sameParty?: boolean;
  sourceScheme?: string;
  sourcePort?: number;
  partitionKey?: {
    topLevelSite: string;
    hasCrossSiteAncestor?: boolean;
  };
};

export type OpenTab = {
  targetId: string;
  url: string;
  title: string;
  faviconUrl?: string;
  type: string;
};
