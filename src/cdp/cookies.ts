import type { CdpCookie } from "../types.ts";
import type { CdpConnection } from "./client.ts";

export async function getAllCookies(
  connection: CdpConnection,
): Promise<CdpCookie[]> {
  try {
    const result = await connection.send<{ cookies: CdpCookie[] }>(
      "Storage.getCookies",
    );
    return result.cookies ?? [];
  } catch {
    const result = await connection.send<{ cookies: CdpCookie[] }>(
      "Network.getAllCookies",
    );
    return result.cookies ?? [];
  }
}

export function sanitizeCookiesForImport(cookies: CdpCookie[]): CdpCookie[] {
  const now = Date.now() / 1000;
  const out: CdpCookie[] = [];

  for (const c of cookies) {
    if (!c.name || c.domain == null || c.path == null) {
      continue;
    }
    if (
      !c.session &&
      typeof c.expires === "number" &&
      c.expires > 0 &&
      c.expires < now
    ) {
      continue;
    }

    const sameSite = c.sameSite;
    let secure = Boolean(c.secure);
    if (sameSite === "None") {
      secure = true;
    }

    out.push({
      ...c,
      secure,
      sameSite,
    });
  }

  return out;
}

export function cookieKey(
  c: Pick<CdpCookie, "domain" | "name" | "path" | "partitionKey">,
): string {
  const partition = c.partitionKey?.topLevelSite ?? "";
  return `${c.domain}\0${c.name}\0${c.path}\0${partition}`;
}

export async function setCookies(
  connection: CdpConnection,
  cookies: CdpCookie[],
): Promise<{ set: number; failed: number }> {
  let set = 0;
  let failed = 0;

  // Prefer batch Storage.setCookies when available.
  try {
    const payload = cookies.map(toSetCookieParam);
    await connection.send("Storage.setCookies", { cookies: payload });
    return { set: cookies.length, failed: 0 };
  } catch {
    // fall through to per-cookie Network.setCookie
  }

  for (const c of cookies) {
    try {
      const result = await connection.send<{ success?: boolean }>(
        "Network.setCookie",
        toSetCookieParam(c),
      );
      if (result.success === false) {
        failed += 1;
      } else {
        set += 1;
      }
    } catch {
      failed += 1;
    }
  }

  return { set, failed };
}

function toSetCookieParam(c: CdpCookie): Record<string, unknown> {
  const param: Record<string, unknown> = {
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    secure: c.secure,
    httpOnly: c.httpOnly,
  };

  if (c.sameSite) {
    param.sameSite = c.sameSite;
  }
  if (!c.session && typeof c.expires === "number" && c.expires > 0) {
    param.expires = c.expires;
  }
  if (c.partitionKey?.topLevelSite) {
    param.partitionKey = {
      topLevelSite: c.partitionKey.topLevelSite,
      hasCrossSiteAncestor: c.partitionKey.hasCrossSiteAncestor ?? false,
    };
  }
  if (c.sourceScheme) {
    param.sourceScheme = c.sourceScheme;
  }
  if (typeof c.sourcePort === "number") {
    param.sourcePort = c.sourcePort;
  }

  return param;
}

/** Summarize cookies without leaking values. */
export function summarizeCookies(cookies: CdpCookie[]): {
  total: number;
  httpOnly: number;
  secure: number;
  session: number;
  domains: number;
} {
  const domains = new Set(cookies.map((c) => c.domain));
  return {
    total: cookies.length,
    httpOnly: cookies.filter((c) => c.httpOnly).length,
    secure: cookies.filter((c) => c.secure).length,
    session: cookies.filter((c) => c.session).length,
    domains: domains.size,
  };
}
