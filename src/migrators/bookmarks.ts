import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ModuleResult } from "../types.ts";

type BookmarkNode = {
  id?: string;
  name: string;
  type: "url" | "folder";
  url?: string;
  date_added?: string;
  date_modified?: string;
  children?: BookmarkNode[];
  guid?: string;
};

type BookmarksFile = {
  checksum?: string;
  version?: number;
  roots: {
    bookmark_bar?: BookmarkNode;
    other?: BookmarkNode;
    synced?: BookmarkNode;
    [key: string]: BookmarkNode | undefined;
  };
};

function loadBookmarks(profilePath: string): BookmarksFile | null {
  const path = join(profilePath, "Bookmarks");
  if (!existsSync(path)) {
    return null;
  }
  return JSON.parse(readFileSync(path, "utf8")) as BookmarksFile;
}

function collectUrls(node: BookmarkNode | undefined, into: Set<string>): void {
  if (!node) {
    return;
  }
  if (node.type === "url" && node.url) {
    into.add(node.url);
  }
  for (const child of node.children ?? []) {
    collectUrls(child, into);
  }
}

function nextId(roots: BookmarksFile["roots"]): number {
  let max = 1;
  const walk = (node: BookmarkNode | undefined) => {
    if (!node) {
      return;
    }
    const n = Number.parseInt(node.id ?? "", 10);
    if (Number.isFinite(n) && n > max) {
      max = n;
    }
    for (const child of node.children ?? []) {
      walk(child);
    }
  };
  walk(roots.bookmark_bar);
  walk(roots.other);
  walk(roots.synced);
  return max + 1;
}

function cloneWithoutDupes(
  node: BookmarkNode,
  existingUrls: Set<string>,
  idGen: { next: number },
): BookmarkNode | null {
  if (node.type === "url") {
    if (!node.url || existingUrls.has(node.url)) {
      return null;
    }
    existingUrls.add(node.url);
    return {
      ...node,
      id: String(idGen.next++),
      children: undefined,
    };
  }

  const children: BookmarkNode[] = [];
  for (const child of node.children ?? []) {
    const cloned = cloneWithoutDupes(child, existingUrls, idGen);
    if (cloned) {
      children.push(cloned);
    }
  }

  if (children.length === 0 && node.name !== "Importiert aus Edge") {
    // keep empty named import folder only if we force it later
  }

  return {
    ...node,
    id: String(idGen.next++),
    children,
  };
}

function chromeTimestamp(): string {
  // Chromium: microseconds since 1601-01-01 UTC
  const unixMs = Date.now();
  const chrome = BigInt(unixMs) * 1000n + 11644473600000000n;
  return chrome.toString();
}

export async function migrateBookmarks(opts: {
  sourceProfilePath: string;
  targetProfilePath: string;
  sourceDisplayName: string;
  dryRun: boolean;
}): Promise<ModuleResult> {
  const source = loadBookmarks(opts.sourceProfilePath);
  if (!source) {
    return {
      module: "bookmarks",
      ok: true,
      dryRun: opts.dryRun,
      message: "No Bookmarks file in source profile",
      counts: { imported: 0 },
    };
  }

  const targetPath = join(opts.targetProfilePath, "Bookmarks");
  let target = loadBookmarks(opts.targetProfilePath);
  if (!target) {
    target = {
      version: 1,
      roots: {
        bookmark_bar: {
          children: [],
          name: "Bookmarks bar",
          type: "folder",
          id: "1",
        },
        other: {
          children: [],
          name: "Other bookmarks",
          type: "folder",
          id: "2",
        },
        synced: {
          children: [],
          name: "Mobile bookmarks",
          type: "folder",
          id: "3",
        },
      },
    };
  }

  const existingUrls = new Set<string>();
  collectUrls(target.roots.bookmark_bar, existingUrls);
  collectUrls(target.roots.other, existingUrls);
  collectUrls(target.roots.synced, existingUrls);

  const idGen = { next: nextId(target.roots) };
  const importChildren: BookmarkNode[] = [];

  for (const rootKey of ["bookmark_bar", "other", "synced"] as const) {
    const root = source.roots[rootKey];
    if (!root?.children?.length) {
      continue;
    }
    const folderName =
      rootKey === "bookmark_bar"
        ? "Lesezeichenleiste"
        : rootKey === "other"
          ? "Andere Lesezeichen"
          : "Mobile Lesezeichen";
    const clonedKids: BookmarkNode[] = [];
    for (const child of root.children) {
      const cloned = cloneWithoutDupes(child, existingUrls, idGen);
      if (cloned) {
        clonedKids.push(cloned);
      }
    }
    if (clonedKids.length > 0) {
      importChildren.push({
        id: String(idGen.next++),
        name: folderName,
        type: "folder",
        date_added: chromeTimestamp(),
        date_modified: chromeTimestamp(),
        children: clonedKids,
      });
    }
  }

  const importedCount = (() => {
    let n = 0;
    const walk = (nodes: BookmarkNode[]) => {
      for (const node of nodes) {
        if (node.type === "url") {
          n += 1;
        }
        if (node.children) {
          walk(node.children);
        }
      }
    };
    walk(importChildren);
    return n;
  })();

  if (opts.dryRun) {
    return {
      module: "bookmarks",
      ok: true,
      dryRun: true,
      message: `Would import ${importedCount} bookmarks into folder "Importiert aus ${opts.sourceDisplayName}"`,
      counts: { imported: importedCount },
    };
  }

  if (importedCount === 0) {
    return {
      module: "bookmarks",
      ok: true,
      dryRun: false,
      message: "No new bookmarks to import (all already present)",
      counts: { imported: 0 },
    };
  }

  if (!target.roots.other) {
    target.roots.other = {
      children: [],
      name: "Other bookmarks",
      type: "folder",
      id: String(idGen.next++),
    };
  }
  target.roots.other.children = target.roots.other.children ?? [];

  const importFolder: BookmarkNode = {
    id: String(idGen.next++),
    name: `Importiert aus ${opts.sourceDisplayName}`,
    type: "folder",
    date_added: chromeTimestamp(),
    date_modified: chromeTimestamp(),
    children: importChildren,
  };
  target.roots.other.children.push(importFolder);

  // Chromium recomputes checksum; strip so browser regenerates it.
  delete target.checksum;

  if (existsSync(targetPath)) {
    copyFileSync(targetPath, `${targetPath}.pre-migrate.bak`);
  }
  writeFileSync(targetPath, JSON.stringify(target, null, 3), "utf8");

  return {
    module: "bookmarks",
    ok: true,
    dryRun: false,
    message: `Imported ${importedCount} bookmarks into "Importiert aus ${opts.sourceDisplayName}"`,
    counts: { imported: importedCount },
  };
}
