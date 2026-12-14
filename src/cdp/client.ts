import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

export type CdpConnection = {
  ws: WebSocket;
  send: <T = unknown>(
    method: string,
    params?: Record<string, unknown>,
  ) => Promise<T>;
  close: () => void;
};

type JsonRpcResponse = {
  id: number;
  result?: unknown;
  error?: { code: number; message: string };
};

function readDevToolsActivePort(userDataDir: string): {
  port: number;
  wsPath: string;
} | null {
  const file = join(userDataDir, "DevToolsActivePort");
  if (!existsSync(file)) {
    return null;
  }
  const lines = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return null;
  }
  const port = Number.parseInt(lines[0]!, 10);
  if (!Number.isFinite(port)) {
    return null;
  }
  return { port, wsPath: lines[1]! };
}

function normalizeDevToolsHttpBase(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return trimmed;
}

async function fetchBrowserWsUrlFromHttp(baseUrl: string): Promise<string> {
  const base = normalizeDevToolsHttpBase(baseUrl);
  const res = await fetch(`${base}/json/version`);
  if (!res.ok) {
    throw new Error(`CDP /json/version failed: HTTP ${res.status} (${base})`);
  }
  const data = (await res.json()) as { webSocketDebuggerUrl?: string };
  if (!data.webSocketDebuggerUrl) {
    throw new Error("CDP version endpoint missing webSocketDebuggerUrl");
  }
  // adb forward often advertises ws://localhost or a phone hostname; rewrite to the HTTP host.
  const advertised = new URL(data.webSocketDebuggerUrl);
  const httpBase = new URL(base);
  advertised.hostname = httpBase.hostname;
  if (httpBase.port) {
    advertised.port = httpBase.port;
  }
  if (advertised.protocol === "ws:" || advertised.protocol === "wss:") {
    return advertised.toString();
  }
  advertised.protocol = httpBase.protocol === "https:" ? "wss:" : "ws:";
  return advertised.toString();
}

async function fetchBrowserWsUrl(port: number): Promise<string> {
  return fetchBrowserWsUrlFromHttp(`http://127.0.0.1:${port}`);
}

function connectWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`WebSocket connect timeout: ${url}`));
    }, 10_000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error(`WebSocket error connecting to ${url}`));
    });
  });
}

function wrapConnection(ws: WebSocket): CdpConnection {
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();

  ws.addEventListener("message", (event) => {
    const text =
      typeof event.data === "string"
        ? event.data
        : new TextDecoder().decode(event.data as ArrayBuffer);
    let msg: JsonRpcResponse;
    try {
      msg = JSON.parse(text) as JsonRpcResponse;
    } catch {
      return;
    }
    if (typeof msg.id !== "number") {
      return;
    }
    const waiter = pending.get(msg.id);
    if (!waiter) {
      return;
    }
    pending.delete(msg.id);
    if (msg.error) {
      waiter.reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
      return;
    }
    waiter.resolve(msg.result);
  });

  const send = <T = unknown>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T> => {
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout for ${method}`));
      }, 30_000);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      ws.send(JSON.stringify({ id, method, params: params ?? {} }));
    });
  };

  return {
    ws,
    send,
    close: () => {
      for (const [id, waiter] of pending) {
        waiter.reject(new Error("CDP connection closed"));
        pending.delete(id);
      }
      ws.close();
    },
  };
}

export async function connectExistingCdp(
  userDataDir: string,
): Promise<CdpConnection> {
  const active = readDevToolsActivePort(userDataDir);
  if (!active) {
    throw new Error(
      `No DevToolsActivePort in ${userDataDir}. Start the browser with remote debugging enabled, or let the migrator relaunch it.`,
    );
  }

  try {
    const wsUrl = await fetchBrowserWsUrl(active.port);
    const ws = await connectWs(wsUrl);
    return wrapConnection(ws);
  } catch {
    // Fall back to path from DevToolsActivePort
    const wsUrl = `ws://127.0.0.1:${active.port}${active.wsPath}`;
    const ws = await connectWs(wsUrl);
    return wrapConnection(ws);
  }
}

/**
 * Connect to a DevTools HTTP endpoint (desktop or adb-forwarded Android).
 * Example: connectToDevToolsHttp("http://127.0.0.1:9222") after
 * `adb forward tcp:9222 localabstract:chrome_devtools_remote`.
 */
export async function connectToDevToolsHttp(
  baseUrl: string,
): Promise<CdpConnection> {
  const wsUrl = await fetchBrowserWsUrlFromHttp(baseUrl);
  const ws = await connectWs(wsUrl);
  return wrapConnection(ws);
}

export type LaunchCdpOptions = {
  executablePath: string;
  userDataDir: string;
  profileDirectory: string;
  port?: number;
};

/** Launch browser with remote debugging and connect. Caller owns the process. */
export async function launchWithCdp(
  opts: LaunchCdpOptions,
): Promise<{ connection: CdpConnection; process: ReturnType<typeof spawn> }> {
  const port = opts.port ?? 0;
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${opts.userDataDir}`,
    `--profile-directory=${opts.profileDirectory}`,
    "--no-first-run",
    "--no-default-browser-check",
  ];

  const child = spawn(opts.executablePath, args, {
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  // Wait for DevToolsActivePort
  const deadline = Date.now() + 20_000;
  let connection: CdpConnection | null = null;
  while (Date.now() < deadline) {
    await Bun.sleep(400);
    try {
      connection = await connectExistingCdp(opts.userDataDir);
      break;
    } catch {
      // retry
    }
  }

  if (!connection) {
    throw new Error(
      `Timed out waiting for CDP on ${opts.executablePath}. Close other instances of this browser and retry.`,
    );
  }

  return { connection, process: child };
}

export async function connectOrLaunch(opts: {
  userDataDir: string;
  executablePath: string | null;
  profileDirectory: string;
  preferExisting: boolean;
  /** When true, do not spawn a second instance (profile already locked). */
  running?: boolean;
}): Promise<{ connection: CdpConnection; launched: boolean }> {
  if (opts.preferExisting || opts.running) {
    try {
      const connection = await connectExistingCdp(opts.userDataDir);
      return { connection, launched: false };
    } catch (err) {
      if (opts.running) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Browser is running but CDP is unavailable (${detail}).\n` +
            `Enable remote debugging (edge://flags → "Enable remote debugging" / DevTools) ` +
            `or fully quit the browser so the migrator can relaunch it with --remote-debugging-port.`,
        );
      }
      // fall through to launch
    }
  }

  if (!opts.executablePath) {
    throw new Error(
      "Browser executable not found and no existing CDP endpoint. Install the browser or enable remote debugging.",
    );
  }

  const { connection } = await launchWithCdp({
    executablePath: opts.executablePath,
    userDataDir: opts.userDataDir,
    profileDirectory: opts.profileDirectory,
  });
  return { connection, launched: true };
}
