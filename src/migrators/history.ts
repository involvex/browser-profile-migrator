import { copyFileSync, existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import type { ModuleResult } from "../types.ts";
import { cleanupFiles, tempPath } from "../utils/temp.ts";

function historyPath(profilePath: string): string {
  return join(profilePath, "History");
}

function faviconsPath(profilePath: string): string {
  return join(profilePath, "Favicons");
}

function copyDbForRead(src: string): string {
  const tmp = tempPath("bpm-history");
  copyFileSync(src, tmp);
  for (const suffix of ["-wal", "-shm"]) {
    if (existsSync(src + suffix)) {
      try {
        copyFileSync(src + suffix, tmp + suffix);
      } catch {
        // ignore
      }
    }
  }
  return tmp;
}

function cleanupTmp(tmp: string): void {
  cleanupFiles(tmp, tmp + "-wal", tmp + "-shm");
}

type UrlRow = {
  id: number;
  url: string;
  title: string;
  visit_count: number;
  typed_count: number;
  last_visit_time: number;
  hidden: number;
};

type VisitRow = {
  id: number;
  url: number;
  visit_time: number;
  from_visit: number;
  transition: number;
  segment_id: number;
  visit_duration: number;
  incremented_omnibox_typed_score?: number;
};

export async function migrateHistory(opts: {
  sourceProfilePath: string;
  targetProfilePath: string;
  dryRun: boolean;
}): Promise<ModuleResult> {
  const srcHistory = historyPath(opts.sourceProfilePath);
  const dstHistory = historyPath(opts.targetProfilePath);

  if (!existsSync(srcHistory)) {
    return {
      module: "history",
      ok: true,
      dryRun: opts.dryRun,
      message: "No History database in source profile",
      counts: { urls: 0, visits: 0 },
    };
  }

  const srcTmp = copyDbForRead(srcHistory);
  let dstTmp: string | null = null;

  try {
    const srcDb = new Database(srcTmp, { readonly: true });
    const sourceUrls = srcDb
      .query(
        `SELECT id, url, title, visit_count, typed_count, last_visit_time, hidden FROM urls`,
      )
      .all() as UrlRow[];
    const sourceVisits = srcDb
      .query(
        `SELECT id, url, visit_time, from_visit, transition, segment_id, visit_duration FROM visits`,
      )
      .all() as VisitRow[];
    srcDb.close();

    if (opts.dryRun) {
      return {
        module: "history",
        ok: true,
        dryRun: true,
        message: `Would merge ${sourceUrls.length} urls and ${sourceVisits.length} visits`,
        counts: { urls: sourceUrls.length, visits: sourceVisits.length },
      };
    }

    if (!existsSync(dstHistory)) {
      copyFileSync(srcHistory, dstHistory);
      const srcFav = faviconsPath(opts.sourceProfilePath);
      const dstFav = faviconsPath(opts.targetProfilePath);
      if (existsSync(srcFav) && !existsSync(dstFav)) {
        copyFileSync(srcFav, dstFav);
      }
      return {
        module: "history",
        ok: true,
        dryRun: false,
        message: `Copied History database (${sourceUrls.length} urls)`,
        counts: { urls: sourceUrls.length, visits: sourceVisits.length },
      };
    }

    copyFileSync(dstHistory, `${dstHistory}.pre-migrate.bak`);
    dstTmp = copyDbForRead(dstHistory);
    // Work on a writable copy, then replace target.
    const workDb = new Database(dstTmp);

    const existingUrls = workDb
      .query(`SELECT id, url FROM urls`)
      .all() as { id: number; url: string }[];
    const urlToId = new Map(existingUrls.map((r) => [r.url, r.id]));

    const existingVisitKeys = new Set(
      (
        workDb
          .query(
            `SELECT u.url as url, v.visit_time as visit_time
             FROM visits v JOIN urls u ON u.id = v.url`,
          )
          .all() as { url: string; visit_time: number }[]
      ).map((r) => `${r.url}\0${r.visit_time}`),
    );

    let maxUrlId =
      (
        workDb.query(`SELECT IFNULL(MAX(id), 0) as m FROM urls`).get() as {
          m: number;
        }
      ).m ?? 0;
    let maxVisitId =
      (
        workDb.query(`SELECT IFNULL(MAX(id), 0) as m FROM visits`).get() as {
          m: number;
        }
      ).m ?? 0;

    const insertUrl = workDb.query(
      `INSERT INTO urls (id, url, title, visit_count, typed_count, last_visit_time, hidden)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const updateUrl = workDb.query(
      `UPDATE urls SET
         title = CASE WHEN length(?1) > length(title) THEN ?1 ELSE title END,
         visit_count = visit_count + ?2,
         typed_count = typed_count + ?3,
         last_visit_time = MAX(last_visit_time, ?4)
       WHERE id = ?5`,
    );
    const insertVisit = workDb.query(
      `INSERT INTO visits (id, url, visit_time, from_visit, transition, segment_id, visit_duration)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );

    const srcIdToDstId = new Map<number, number>();
    let urlsAdded = 0;
    let visitsAdded = 0;

    workDb.exec("BEGIN");
    try {
      for (const row of sourceUrls) {
        const existing = urlToId.get(row.url);
        if (existing != null) {
          srcIdToDstId.set(row.id, existing);
          updateUrl.run(
            row.title ?? "",
            0,
            0,
            row.last_visit_time,
            existing,
          );
          continue;
        }
        maxUrlId += 1;
        insertUrl.run(
          maxUrlId,
          row.url,
          row.title ?? "",
          row.visit_count,
          row.typed_count,
          row.last_visit_time,
          row.hidden,
        );
        urlToId.set(row.url, maxUrlId);
        srcIdToDstId.set(row.id, maxUrlId);
        urlsAdded += 1;
      }

      for (const visit of sourceVisits) {
        const dstUrlId = srcIdToDstId.get(visit.url);
        if (dstUrlId == null) {
          continue;
        }
        const srcUrl = sourceUrls.find((u) => u.id === visit.url)?.url;
        if (!srcUrl) {
          continue;
        }
        const key = `${srcUrl}\0${visit.visit_time}`;
        if (existingVisitKeys.has(key)) {
          continue;
        }
        maxVisitId += 1;
        insertVisit.run(
          maxVisitId,
          dstUrlId,
          visit.visit_time,
          0,
          visit.transition,
          0,
          visit.visit_duration ?? 0,
        );
        existingVisitKeys.add(key);
        visitsAdded += 1;
      }
      workDb.exec("COMMIT");
    } catch (e) {
      workDb.exec("ROLLBACK");
      throw e;
    }

    workDb.close();

    // Replace live History with merged copy (browser must be closed).
    copyFileSync(dstTmp, dstHistory);
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      const p = dstHistory + suffix;
      if (existsSync(p)) {
        try {
          unlinkSync(p);
        } catch {
          // ignore
        }
      }
    }

    // Best-effort favicons copy if target missing
    const srcFav = faviconsPath(opts.sourceProfilePath);
    const dstFav = faviconsPath(opts.targetProfilePath);
    if (existsSync(srcFav) && !existsSync(dstFav)) {
      copyFileSync(srcFav, dstFav);
    }

    return {
      module: "history",
      ok: true,
      dryRun: false,
      message: `Merged history: +${urlsAdded} urls, +${visitsAdded} visits`,
      counts: { urlsAdded, visitsAdded, sourceUrls: sourceUrls.length },
    };
  } finally {
    cleanupTmp(srcTmp);
    if (dstTmp) {
      cleanupTmp(dstTmp);
    }
  }
}
