import { existsSync } from "node:fs";
import type { BrowserDefinition } from "./registry.ts";

/** Returns true if any process matching the definition is running. */
export async function isBrowserRunning(
  def: BrowserDefinition,
): Promise<boolean> {
  if (process.platform !== "win32") {
    return false;
  }

  const names = def.processNames.map((n) => `${n}.exe`).join(",");
  const proc = Bun.spawn(
    [
      "powershell",
      "-NoProfile",
      "-Command",
      `@(Get-Process -Name ${def.processNames.map((n) => `'${n}'`).join(",")} -ErrorAction SilentlyContinue).Count`,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const out = (await new Response(proc.stdout).text()).trim();
  await proc.exited;
  const count = Number.parseInt(out, 10);
  if (!Number.isFinite(count) || count <= 0) {
    return false;
  }

  // Brave Stable and Nightly share process name "brave".
  // Prefer path-based check when we can resolve an executable.
  if (def.id === "brave" || def.id === "brave-nightly") {
    return isBraveVariantRunning(def);
  }

  void names;
  return count > 0;
}

async function isBraveVariantRunning(def: BrowserDefinition): Promise<boolean> {
  const marker =
    def.id === "brave-nightly"
      ? "Brave-Browser-Nightly"
      : "Brave-Browser\\";
  const script = `
$procs = Get-CimInstance Win32_Process -Filter "Name='brave.exe'" -ErrorAction SilentlyContinue
$hit = $false
foreach ($p in $procs) {
  if ($p.ExecutablePath -and ($p.ExecutablePath -like '*${marker}*')) { $hit = $true; break }
  if ($p.CommandLine -and ($p.CommandLine -like '*${marker}*')) { $hit = $true; break }
}
if ($hit) { '1' } else { '0' }
`.trim();

  const proc = Bun.spawn(
    ["powershell", "-NoProfile", "-Command", script],
    { stdout: "pipe", stderr: "pipe" },
  );
  const out = (await new Response(proc.stdout).text()).trim();
  await proc.exited;
  return out === "1";
}

export function resolveExecutable(def: BrowserDefinition): string | null {
  for (const candidate of def.executableCandidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}
