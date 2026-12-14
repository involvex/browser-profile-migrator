import {
  copyFileSync,
  existsSync,
  readdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { OpenTab } from "../types.ts";

/** Chromium Session_* command ids (live windows). */
const CMD_UPDATE_TAB_NAVIGATION = 6;
const CMD_SET_SELECTED_NAVIGATION_INDEX = 7;
const CMD_SET_TAB_WINDOW = 0;
const CMD_SET_TAB_INDEX_IN_WINDOW = 2;
const CMD_TAB_CLOSED = 16;
const CMD_WINDOW_CLOSED = 17;

const SKIP_URL_PREFIXES = [
  "chrome://",
  "chrome-extension://",
  "edge://",
  "brave://",
  "devtools://",
  "about:",
  "chrome-untrusted://",
];

type NavEntry = { index: number; url: string; title: string };
type TabState = {
  windowId: number | null;
  selected: number | null;
  navs: Map<number, NavEntry>;
  closed: boolean;
};

class PickleReader {
  private view: DataView;
  private offset = 0;
  ok = true;

  constructor(buf: Uint8Array) {
    // Pickle payload starts after uint32 payload size header.
    if (buf.byteLength < 4) {
      this.ok = false;
      this.view = new DataView(new ArrayBuffer(0));
      return;
    }
    const outer = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const payloadSize = outer.getUint32(0, true);
    const start = 4;
    const end = Math.min(buf.byteLength, start + payloadSize);
    this.view = new DataView(buf.buffer, buf.byteOffset + start, end - start);
  }

  private align(): void {
    const rem = this.offset % 4;
    if (rem !== 0) {
      this.offset += 4 - rem;
    }
  }

  private ensure(n: number): boolean {
    if (!this.ok || this.offset + n > this.view.byteLength) {
      this.ok = false;
      return false;
    }
    return true;
  }

  int32(): number {
    this.align();
    if (!this.ensure(4)) {
      return 0;
    }
    const v = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return v;
  }

  uint32(): number {
    this.align();
    if (!this.ensure(4)) {
      return 0;
    }
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }

  /** Length-prefixed UTF-8 string. */
  str(): string {
    this.align();
    if (!this.ensure(4)) {
      return "";
    }
    const len = this.view.getInt32(this.offset, true);
    this.offset += 4;
    if (len < 0 || !this.ensure(len)) {
      this.ok = false;
      return "";
    }
    const bytes = new Uint8Array(
      this.view.buffer,
      this.view.byteOffset + this.offset,
      len,
    );
    this.offset += len;
    this.align();
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }

  /** Length-prefixed UTF-16LE string (char count). */
  str16(): string {
    this.align();
    if (!this.ensure(4)) {
      return "";
    }
    const chars = this.view.getInt32(this.offset, true);
    this.offset += 4;
    const byteLen = chars * 2;
    if (chars < 0 || !this.ensure(byteLen)) {
      this.ok = false;
      return "";
    }
    const bytes = new Uint8Array(
      this.view.buffer,
      this.view.byteOffset + this.offset,
      byteLen,
    );
    this.offset += byteLen;
    this.align();
    return new TextDecoder("utf-16le", { fatal: false }).decode(bytes);
  }

  /** Skip a length-prefixed byte blob (page state). */
  skipBytes(): void {
    this.align();
    if (!this.ensure(4)) {
      return;
    }
    const len = this.view.getInt32(this.offset, true);
    this.offset += 4;
    if (len < 0 || !this.ensure(len)) {
      this.ok = false;
      return;
    }
    this.offset += len;
    this.align();
  }
}

function readNav(payload: Uint8Array): {
  tabId: number;
  index: number;
  url: string;
  title: string;
} | null {
  const p = new PickleReader(payload);
  const tabId = p.int32();
  const index = p.int32();
  const url = p.str();
  const title = p.str16();
  // page state + transition may follow; ignore failures after required fields
  if (!p.ok || !url) {
    return null;
  }
  return { tabId, index, url, title };
}

function readSelectedIndex(payload: Uint8Array): {
  tabId: number;
  index: number;
} | null {
  const p = new PickleReader(payload);
  const tabId = p.int32();
  const index = p.int32();
  if (!p.ok) {
    return null;
  }
  return { tabId, index };
}

function readTabWindow(payload: Uint8Array): {
  tabId: number;
  windowId: number;
} | null {
  const p = new PickleReader(payload);
  const tabId = p.int32();
  const windowId = p.int32();
  if (!p.ok) {
    return null;
  }
  return { tabId, windowId };
}

function readClosedId(payload: Uint8Array): number | null {
  const p = new PickleReader(payload);
  const id = p.int32();
  if (!p.ok) {
    return null;
  }
  return id;
}

function shouldKeepUrl(url: string): boolean {
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return false;
  }
  return !SKIP_URL_PREFIXES.some((p) => url.startsWith(p));
}

function parseSnssCommands(
  data: Uint8Array,
): { id: number; payload: Uint8Array }[] {
  if (data.byteLength < 8) {
    return [];
  }
  const magic = String.fromCharCode(data[0]!, data[1]!, data[2]!, data[3]!);
  if (magic !== "SNSS") {
    return [];
  }
  const cmds: { id: number; payload: Uint8Array }[] = [];
  let offset = 8; // magic + version
  while (offset + 3 <= data.byteLength) {
    const size = data[offset]! | (data[offset + 1]! << 8);
    offset += 2;
    if (size < 1 || offset + size > data.byteLength) {
      break;
    }
    const id = data[offset]!;
    const payload = data.subarray(offset + 1, offset + size);
    cmds.push({ id, payload });
    offset += size;
  }
  return cmds;
}

function replaySession(cmds: { id: number; payload: Uint8Array }[]): OpenTab[] {
  const tabs = new Map<number, TabState>();
  const closedWindows = new Set<number>();

  const get = (id: number): TabState => {
    let t = tabs.get(id);
    if (!t) {
      t = { windowId: null, selected: null, navs: new Map(), closed: false };
      tabs.set(id, t);
    }
    return t;
  };

  for (const cmd of cmds) {
    switch (cmd.id) {
      case CMD_UPDATE_TAB_NAVIGATION: {
        const nav = readNav(cmd.payload);
        if (!nav) {
          break;
        }
        get(nav.tabId).navs.set(nav.index, {
          index: nav.index,
          url: nav.url,
          title: nav.title,
        });
        break;
      }
      case CMD_SET_SELECTED_NAVIGATION_INDEX: {
        const sel = readSelectedIndex(cmd.payload);
        if (!sel) {
          break;
        }
        get(sel.tabId).selected = sel.index;
        break;
      }
      case CMD_SET_TAB_WINDOW: {
        const tw = readTabWindow(cmd.payload);
        if (!tw) {
          break;
        }
        get(tw.tabId).windowId = tw.windowId;
        break;
      }
      case CMD_TAB_CLOSED: {
        const id = readClosedId(cmd.payload);
        if (id != null) {
          get(id).closed = true;
        }
        break;
      }
      case CMD_WINDOW_CLOSED: {
        const id = readClosedId(cmd.payload);
        if (id != null) {
          closedWindows.add(id);
        }
        break;
      }
      case CMD_SET_TAB_INDEX_IN_WINDOW:
      default:
        break;
    }
  }

  const out: OpenTab[] = [];
  const seenUrls = new Set<string>();

  for (const [tabId, tab] of tabs) {
    if (tab.closed) {
      continue;
    }
    if (tab.windowId != null && closedWindows.has(tab.windowId)) {
      continue;
    }
    let entry: NavEntry | undefined;
    if (tab.selected != null) {
      entry = tab.navs.get(tab.selected);
    }
    if (!entry) {
      let best = -1;
      for (const idx of tab.navs.keys()) {
        if (idx > best) {
          best = idx;
        }
      }
      if (best >= 0) {
        entry = tab.navs.get(best);
      }
    }
    if (!entry || !shouldKeepUrl(entry.url)) {
      continue;
    }
    if (seenUrls.has(entry.url)) {
      continue;
    }
    seenUrls.add(entry.url);
    out.push({
      targetId: `snss-${tabId}`,
      url: entry.url,
      title: entry.title || entry.url,
      type: "page",
    });
  }

  return out;
}

function listSessionCandidates(
  sessionsDir: string,
  prefix: string,
): { path: string; mtime: number; size: number }[] {
  if (!existsSync(sessionsDir)) {
    return [];
  }
  const out: { path: string; mtime: number; size: number }[] = [];
  for (const name of readdirSync(sessionsDir)) {
    if (!name.startsWith(prefix) || name.endsWith(".tmp")) {
      continue;
    }
    const path = join(sessionsDir, name);
    const st = statSync(path);
    if (!st.isFile() || st.size < 16) {
      continue;
    }
    out.push({ path, mtime: st.mtimeMs, size: st.size });
  }
  // Newest first; prefer larger files when mtimes are close.
  return out.sort((a, b) => b.mtime - a.mtime || b.size - a.size);
}

async function readSharedFile(path: string): Promise<Uint8Array> {
  try {
    return new Uint8Array(await Bun.file(path).arrayBuffer());
  } catch {
    // ignore — try copies below
  }

  const tmp = join(process.env.TEMP ?? "/tmp", `bpm-snss-${randomUUID()}.bin`);
  try {
    try {
      copyFileSync(path, tmp);
    } catch {
      // PowerShell can sometimes copy locked Chromium session files.
      const proc = Bun.spawn(
        [
          "powershell",
          "-NoProfile",
          "-Command",
          `Copy-Item -LiteralPath '${path.replace(/'/g, "''")}' -Destination '${tmp.replace(/'/g, "''")}' -Force`,
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      await proc.exited;
      if (proc.exitCode !== 0 || !existsSync(tmp)) {
        throw new Error(`Unable to read locked session file: ${path}`);
      }
    }
    return new Uint8Array(await Bun.file(tmp).arrayBuffer());
  } finally {
    try {
      if (existsSync(tmp)) {
        unlinkSync(tmp);
      }
    } catch {
      // ignore
    }
  }
}

/**
 * Read currently open tabs from Chromium Session_* SNSS files.
 * Needed because Edge/Chrome discard sleeping tabs from CDP Target.getTargets.
 */
export async function getOpenTabsFromSession(
  profilePath: string,
): Promise<OpenTab[]> {
  const sessionsDir = join(profilePath, "Sessions");
  const candidates = listSessionCandidates(sessionsDir, "Session_");
  if (candidates.length === 0) {
    return [];
  }

  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      const bytes = await readSharedFile(candidate.path);
      const tabs = replaySession(parseSnssCommands(bytes));
      if (tabs.length > 0) {
        return tabs;
      }
      // Empty parse — try next candidate (may be a stub rewrite).
    } catch (err) {
      lastError = err;
    }
  }

  if (lastError) {
    if (lastError instanceof Error) {
      throw lastError;
    }
    throw new Error(
      typeof lastError === "string"
        ? lastError
        : "Failed to read Chromium session file",
      { cause: lastError },
    );
  }
  return [];
}
